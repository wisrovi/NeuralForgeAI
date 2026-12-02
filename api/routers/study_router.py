"""Study submission and monitoring router for NeuralForge API."""

import asyncio
import json
import os
from typing import Any, Optional
import urllib.parse
import urllib.request
import yaml
from celery.result import AsyncResult
from fastapi import APIRouter, File, Form, HTTPException, UploadFile

from celery_config import app as celery_app
from dto.api_dto import StudyStatusDTO, TasksReportDTO, TrainResponseDTO
from pipelines import neuralforge_api_training_pipeline
from utils.celery_service import CeleryService
from utils.preflight import normalize_fitness_and_routing
from utils.redis_service import RedisService
from utils.time_parser import normalize_train_time, parse_scheduled_eta

router = APIRouter()
celery_svc = CeleryService(celery_app)
redis_svc = RedisService(celery_app.conf.broker_url)


def _resolve_default_mlflow_uri() -> str:
    """Derives the MLflow Tracking URI from environment variables or CONTROL_HOST."""
    control_host = os.getenv("CONTROL_HOST", "localhost")
    return os.getenv("MLFLOW_TRACKING_URI") or f"http://{control_host}:23435"


def get_mlflow_study_info(study_name: str, base_url: Optional[str] = None) -> dict[str, Any]:
    """Resolves experiment ID, latest run ID, and real metrics from MLflow Tracking server."""
    resolved_base_url = (base_url or _resolve_default_mlflow_uri()).rstrip("/")
    info: dict[str, Any] = {
        "experiment_id": None,
        "run_id": None,
        "url": f"{resolved_base_url}/",
        "metrics": {},
    }
    if not study_name:
        return info

    try:
        encoded_name = urllib.parse.quote(study_name)
        exp_req = urllib.request.Request(
            f"{resolved_base_url}/api/2.0/mlflow/experiments/get-by-name?experiment_name={encoded_name}"
        )
        with urllib.request.urlopen(exp_req, timeout=1.5) as resp:
            exp_data = json.loads(resp.read().decode())
            exp_id = exp_data.get("experiment", {}).get("experiment_id")
            if exp_id:
                info["experiment_id"] = exp_id
                info["url"] = f"{resolved_base_url}/#/experiments/{exp_id}"

                runs_payload = json.dumps({
                    "experiment_ids": [exp_id],
                    "max_results": 1,
                    "order_by": ["start_time DESC"],
                }).encode("utf-8")
                runs_req = urllib.request.Request(
                    f"{resolved_base_url}/api/2.0/mlflow/runs/search",
                    data=runs_payload,
                    headers={"Content-Type": "application/json"},
                )
                with urllib.request.urlopen(runs_req, timeout=1.5) as r2:
                    runs_data = json.loads(r2.read().decode())
                    runs_list = runs_data.get("runs", [])
                    if runs_list:
                        run = runs_list[0]
                        run_id = run.get("info", {}).get("run_id")
                        if run_id:
                            info["run_id"] = run_id
                            info["url"] = f"{resolved_base_url}/#/experiments/{exp_id}/runs/{run_id}"

                            raw_metrics = run.get("data", {}).get("metrics", [])
                            metrics_map = {m["key"]: m["value"] for m in raw_metrics if "key" in m and "value" in m}
                            info["metrics"] = metrics_map
    except Exception as exc:
        print(f"[MLflow Info] Could not resolve MLflow link for {study_name}: {exc}")
    return info


def _resolve_study_lifecycle_state(
    celery_state: str,
    celery_ready: bool,
    celery_result: Any,
    meta: dict[str, Any],
) -> tuple[str, bool]:
    """Reconciles Celery manage_study task state with Redis multi-trial metadata.

    Prevents intermediate Trial 0 results_data in Redis from prematurely marking a
    multi-trial study as COMPLETED while manage_study is still STARTED/RUNNING/RETRY.

    Args:
        celery_state: Current Celery AsyncResult state string.
        celery_ready: Whether Celery AsyncResult reports ready().
        celery_result: Optional Celery return value when ready.
        meta: Redis study metadata dictionary.

    Returns:
        tuple[str, bool]: Resolved (state, ready) pair.
    """
    is_cancelled = bool(meta.get("cancelled")) or celery_state == "REVOKED"
    if celery_ready and isinstance(celery_result, dict):
        if str(celery_result.get("status", "")).upper() in ("CANCELLED", "REVOKED"):
            is_cancelled = True

    if is_cancelled:
        return "REVOKED", True

    if celery_state in ("STARTED", "RUNNING", "RETRY"):
        return "STARTED", False

    if celery_state == "FAILURE":
        return "FAILURE", True

    has_active_trial = bool(meta.get("active_trial"))
    completed_trials = meta.get("completed_trials")
    total_trials = meta.get("total_trials")
    has_more_trials = (
        completed_trials is not None
        and total_trials is not None
        and int(completed_trials) < int(total_trials)
    )

    if celery_state in ("SUCCESS", "COMPLETED"):
        if has_active_trial:
            return "STARTED", False
        return "COMPLETED", True

    if has_active_trial or (meta.get("results_data") and has_more_trials):
        return "STARTED", False

    if meta.get("results_data") and not has_active_trial and not has_more_trials:
        return "COMPLETED", True

    return celery_state, celery_ready


def _build_study_details_sync(study_id: str) -> dict[str, Any]:
    """Synchronously gathers Celery state, Redis metadata, and MLflow telemetry."""
    task_result = AsyncResult(study_id, app=celery_app)
    celery_state = str(task_result.state)
    celery_ready = bool(task_result.ready())
    celery_payload = task_result.result if celery_ready else None

    meta = redis_svc.get_study_metadata(study_id)
    resolved_state, resolved_ready = _resolve_study_lifecycle_state(
        celery_state, celery_ready, celery_payload, meta
    )

    response: dict[str, Any] = {"study_id": study_id}
    response.update(meta)
    response["state"] = resolved_state
    response["ready"] = resolved_ready

    if resolved_ready and celery_ready and isinstance(celery_payload, dict):
        response["result"] = celery_payload
        best_val = celery_payload.get("best_value")
        if best_val is not None:
            res_data = response.setdefault("results_data", {})
            if isinstance(res_data, dict):
                best_float = float(best_val)
                curr_acc = float(res_data.get("accuracy", 0))
                final_acc = max(best_float, curr_acc)
                res_data["accuracy"] = final_acc
                res_data["fitness"] = final_acc
                res_data["best_value"] = best_float

    study_name = response.get("study_name") or response.get("config", {}).get("sweeper", {}).get("study_name")
    if study_name:
        mlflow_uri = _resolve_default_mlflow_uri()
        mlflow_info = get_mlflow_study_info(study_name, mlflow_uri)
        if mlflow_info.get("url"):
            response["mlflow_url"] = mlflow_info["url"]
            response["mlflow_experiment_id"] = mlflow_info.get("experiment_id")
            response["mlflow_run_id"] = mlflow_info.get("run_id")

            if resolved_ready and resolved_state == "COMPLETED" and isinstance(response.get("results_data"), dict):
                response["results_data"]["mlflow_url"] = mlflow_info["url"]
                response["results_data"]["mlflow_experiment_id"] = mlflow_info.get("experiment_id")
                response["results_data"]["mlflow_run_id"] = mlflow_info.get("run_id")

            if mlflow_info.get("metrics"):
                response["real_metrics"] = mlflow_info["metrics"]
                if resolved_ready and resolved_state == "COMPLETED" and isinstance(response.get("results_data"), dict):
                    response["results_data"]["real_metrics"] = mlflow_info["metrics"]
                    for k, v in mlflow_info["metrics"].items():
                        response["results_data"][k] = v

    if "real_metrics" in response:
        metrics = response["real_metrics"]
        if any(k in metrics for k in ("metrics/mAP50(B)", "metrics/mAP50B", "val/box_loss")):
            response["current_epoch"] = response.get("current_epoch", 1)

    if resolved_state == "COMPLETED" and response.get("results_data"):
        response.pop("error_data", None)
    return response


def _cancel_study_sync(study_id: str) -> dict[str, Any]:
    """Synchronously flags study/trial cancellation in Redis and revokes Celery tasks."""
    trial_task_id = redis_svc.cancel_study(study_id)
    celery_svc.revoke_task(study_id, terminate_invokers=False)
    if trial_task_id:
        celery_svc.revoke_task(trial_task_id, terminate_invokers=True)
    result: dict[str, Any] = {"status": "Cancellation requested", "study_id": study_id}
    if trial_task_id:
        result["active_trial_id"] = trial_task_id
    return result


@router.post("/train", response_model=TrainResponseDTO)
async def start_training(
    config_file: UploadFile = File(...),
    mode: str = Form("public", description="Execution mode: public or private"),
    worker_name: Optional[str] = Form(None, description="Target worker name (for private mode)"),
    priority: str = Form("medium", description="Priority: high, medium, low (public mode only)"),
    start_at: Optional[str] = Form(None, description="Optional scheduled execution time"),
) -> TrainResponseDTO:
    """Launches a new training study based on a YAML configuration."""
    if not config_file.filename or not config_file.filename.lower().endswith((".yaml", ".yml")):
        raise HTTPException(status_code=400, detail="File must be a YAML (.yaml or .yml)")

    content = await config_file.read()
    config_data = yaml.safe_load(content)
    if not isinstance(config_data, dict):
        raise HTTPException(status_code=400, detail="Invalid YAML: content must be a dictionary")

    train_block, user_time_hours = normalize_train_time(config_data.get("train"))
    if train_block:
        config_data["train"] = train_block

    target_info = normalize_fitness_and_routing(config_data, mode, worker_name, priority)

    eta_datetime = parse_scheduled_eta(start_at or config_data.get("start_at"))
    if eta_datetime:
        config_data.setdefault("schedule", {})["start_at"] = eta_datetime.isoformat()

    pipe = neuralforge_api_training_pipeline()
    context = await asyncio.to_thread(
        pipe.run,
        {
            "config_data": config_data,
            "eta_datetime": eta_datetime,
            "user_time_hours": user_time_hours,
        },
    )

    return TrainResponseDTO(
        status="Scheduled" if eta_datetime else "Queued",
        study_id=context["study_id"],
        mode=mode,
        routing=target_info,
        scheduled_eta=eta_datetime.isoformat() if eta_datetime else None,
    )


@router.get("/workers")
async def get_available_workers() -> dict[str, Any]:
    """Retrieves a list of active workers and their queues."""
    workers = await asyncio.to_thread(celery_svc.inspect_active_queues)
    return {"count": len(workers), "workers": workers}


@router.get("/status/{study_id}", response_model=StudyStatusDTO)
async def get_status(study_id: str) -> StudyStatusDTO:
    """Gets the status and result of a specific study."""
    def _fetch() -> StudyStatusDTO:
        res = AsyncResult(study_id, app=celery_app)
        return StudyStatusDTO(
            study_id=study_id,
            state=str(res.state),
            ready=res.ready(),
            result=str(res.result) if res.state == "FAILURE" else (res.result if res.ready() else None),
        )

    return await asyncio.to_thread(_fetch)


@router.get("/study/{study_id}")
async def get_study_details(study_id: str) -> dict[str, Any]:
    """Gets detailed study status without blocking the FastAPI event loop."""
    return await asyncio.to_thread(_build_study_details_sync, study_id)


@router.post("/study/{study_id}/cancel")
async def cancel_study(study_id: str) -> dict[str, Any]:
    """Cancels a study across Redis (7d TTL), thread-pool managers, and active GPU invokers."""
    return await asyncio.to_thread(_cancel_study_sync, study_id)


@router.get("/tasks", response_model=TasksReportDTO)
async def list_tasks() -> TasksReportDTO:
    """Lists tasks both in the Redis queue and currently running."""
    def _collect_report() -> TasksReportDTO:
        report = TasksReportDTO()
        try:
            client = redis_svc.get_client()
            for q in ["managers", "gpus_high", "gpus_medium", "gpus_low", "gpus"]:
                length = client.llen(q)
                if length > 0:
                    report.queued[q] = length
                    report.total_queued += length
            report.running = celery_svc.inspect_running_tasks()
        except Exception as exc:
            report.error = str(exc)
        return report

    return await asyncio.to_thread(_collect_report)


@router.delete("/tasks/{task_id}")
async def delete_task(task_id: str) -> dict[str, Any]:
    """Revokes a task safely across managers and GPU invokers."""
    await asyncio.to_thread(celery_svc.revoke_task, task_id)
    return {"status": "revoked", "task_id": task_id}
