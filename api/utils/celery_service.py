"""Celery task dispatcher and cluster control utilities."""

from typing import Any, Optional
from celery import Celery
from celery.result import AsyncResult

DEFAULT_SCANNABLE_QUEUES: tuple[str, ...] = (
    "managers",
    "gpus_high",
    "gpus_medium",
    "gpus_low",
    "gpus",
    "wyolo_gpu_queue",
)


class CeleryService:
    """Service wrapping Celery task orchestration and control inspection."""

    def __init__(self, app: Celery) -> None:
        """Initializes CeleryService with Celery instance.

        Args:
            app: Celery application instance.
        """
        self.app = app

    def dispatch_manage_study(self, config_data: dict[str, Any], eta: Optional[Any] = None) -> AsyncResult:
        """Enqueues manage_study task on managers queue.

        Args:
            config_data: Study configuration payload.
            eta: Optional execution ETA datetime.

        Returns:
            AsyncResult: Celery async job handle.
        """
        send_kwargs: dict[str, Any] = {"args": [config_data], "queue": "managers"}
        if eta:
            send_kwargs["eta"] = eta
        return self.app.send_task("tasks.manage_study", **send_kwargs)

    @staticmethod
    def _is_manager_worker(worker_name: str, queues: Optional[list[str]] = None) -> bool:
        """Determines whether a Celery worker belongs to the thread-pool manager tier.

        Args:
            worker_name: Celery worker node identifier.
            queues: Optional list of queue names consumed by the worker.

        Returns:
            bool: True if the worker is a manager node where terminate=True/pull is unsupported.
        """
        if "NAS_Train_service" in worker_name or "neuralforge-manager" in worker_name:
            return True
        if queues and "managers" in queues:
            return True
        return False

    def get_invoker_destinations(self) -> list[str]:
        """Identifies non-manager Celery invoker worker destinations safe for SIGKILL and pulls.

        Returns:
            list[str]: Non-manager invoker worker names.
        """
        destinations: list[str] = []
        queues_by_worker = self.inspect_active_queues()
        for worker_name, queues in queues_by_worker.items():
            if not self._is_manager_worker(worker_name, queues):
                destinations.append(worker_name)

        if not destinations:
            for task_info in self.inspect_running_tasks():
                worker_name = str(task_info.get("worker") or "")
                task_name = str(task_info.get("name") or "")
                if (
                    not worker_name
                    or self._is_manager_worker(worker_name)
                    or task_name == "tasks.manage_study"
                ):
                    continue
                if worker_name not in destinations:
                    destinations.append(worker_name)
        return destinations

    def get_scannable_queues(self) -> list[str]:
        """Builds deduplicated queue list including shared queues and active private IP queues.

        Returns:
            list[str]: Ordered queue names to inspect for pending Redis tasks.
        """
        queues_to_scan: list[str] = list(DEFAULT_SCANNABLE_QUEUES)
        for worker_queues in self.inspect_active_queues().values():
            for q_name in worker_queues:
                if q_name and q_name not in queues_to_scan:
                    queues_to_scan.append(q_name)
        return queues_to_scan

    def revoke_task(self, task_id: str, terminate_invokers: bool = True) -> None:
        """Safely revokes a Celery task without crashing thread-pool manager workers.

        Args:
            task_id: Task UUID string to revoke.
            terminate_invokers: Whether to also send terminate=True (SIGKILL) to GPU invokers.
        """
        self.app.control.revoke(task_id, terminate=False)
        if terminate_invokers:
            invoker_destinations = self.get_invoker_destinations()
            if invoker_destinations:
                self.app.control.revoke(
                    task_id,
                    terminate=True,
                    signal="SIGKILL",
                    destination=invoker_destinations,
                )

    def inspect_active_queues(self) -> dict[str, list[str]]:
        """Queries active workers and their configured queues.

        Returns:
            dict[str, list[str]]: Worker names mapped to queue names.
        """
        workers_info: dict[str, list[str]] = {}
        try:
            inspector = self.app.control.inspect(timeout=1.5)
            active_queues = inspector.active_queues()
            if active_queues:
                for worker_name, queues in active_queues.items():
                    workers_info[worker_name] = [q.get("name", "") for q in queues]
        except Exception:
            return {}
        return workers_info

    def inspect_running_tasks(self) -> list[dict[str, Any]]:
        """Queries all running tasks across active workers.

        Returns:
            list[dict[str, Any]]: List of running task summaries.
        """
        running: list[dict[str, Any]] = []
        try:
            inspector = self.app.control.inspect(timeout=1.0)
            active = inspector.active()
            if active:
                for worker, tasks in active.items():
                    for t in tasks:
                        running.append(
                            {
                                "worker": worker,
                                "id": t.get("id"),
                                "name": t.get("name"),
                                "args": str(t.get("args"))[:100],
                            }
                        )
        except Exception:
            return []
        return running

    def broadcast_docker_pull(self, image_name: str) -> tuple[int, int, dict[str, Any]]:
        """Broadcasts force_docker_pull command exclusively to non-manager GPU invokers.

        Args:
            image_name: Docker image name with tag to pull.

        Returns:
            tuple[int, int, dict[str, Any]]: Success count, fail count, node responses.
        """
        destinations = self.get_invoker_destinations()
        if not destinations:
            return 0, 0, {}

        responses = self.app.control.broadcast(
            "force_docker_pull",
            arguments={"image_name": image_name},
            destination=destinations,
            reply=True,
            timeout=8.0,
        )
        if not responses:
            return 0, 0, {}

        formatted_responses: dict[str, Any] = {}
        success_count = 0
        failed_count = 0

        for response in responses:
            for node, details in response.items():
                if isinstance(details, dict):
                    if details.get("status", "unknown") == "success":
                        success_count += 1
                    else:
                        failed_count += 1
                    formatted_responses[node] = details
                else:
                    failed_count += 1
                    formatted_responses[node] = {"status": "error", "error": str(details)}

        return success_count, failed_count, formatted_responses
