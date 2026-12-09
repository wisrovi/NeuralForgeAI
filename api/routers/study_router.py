"""Study submission, monitoring, and artifact download router for NeuralForge API."""

import asyncio
from typing import Any, Optional
import yaml
from celery.result import AsyncResult
from fastapi import APIRouter, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import StreamingResponse

from celery_config import app as celery_app
from dto.api_dto import StudyStatusDTO, TasksReportDTO, TrainResponseDTO
from pipelines import neuralforge_api_training_pipeline
from utils.celery_service import CeleryService
from utils.mlflow_service import (
    get_mlflow_study_info,
    open_study_artifact_stream,
    resolve_default_mlflow_uri as _resolve_default_mlflow_uri,
)
from utils.preflight import normalize_fitness_and_routing
from utils.redis_service import RedisService
from utils.study_lifecycle import (
    build_study_details,
    resolve_study_lifecycle_state as _resolve_study_lifecycle_state,
)
from utils.time_parser import normalize_train_time, parse_scheduled_eta

router = APIRouter()
celery_svc = CeleryService(celery_app)
redis_svc = RedisService(celery_app.conf.broker_url)


def _build_study_details_sync(study_id: str) -> dict[str, Any]:
    """Synchronously gathers Celery state, Redis metadata, and MLflow telemetry."""
    return build_study_details(
        study_id, celery_app, redis_svc, AsyncResult, get_mlflow_study_info
    )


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
    user_id: Optional[str] = Form(None, description="Optional initiating user ID"),
    author: Optional[str] = Form(None, description="Optional initiating author name"),
    username: Optional[str] = Form(None, description="Optional username alias"),
    project_id: Optional[str] = Form(None, description="Optional project registry ID"),
    project_name: Optional[str] = Form(None, description="Optional project registry name"),
) -> TrainResponseDTO:
    """Launches a new training study based on a YAML configuration."""
    if not config_file.filename or not config_file.filename.lower().endswith((".yaml", ".yml")):
        raise HTTPException(status_code=400, detail="File must be a YAML (.yaml or .yml)")

    config_data = yaml.safe_load(await config_file.read())
    if not isinstance(config_data, dict):
        raise HTTPException(status_code=400, detail="Invalid YAML: content must be a dictionary")

    meta_block = config_data.get("metadata") if isinstance(config_data.get("metadata"), dict) else {}
    for key, val in (("user_id", user_id), ("project_id", project_id), ("project_name", project_name)):
        if val:
            meta_block[key] = val
    if author or username:
        meta_block.setdefault("author", author or username)
    if meta_block:
        config_data["metadata"] = meta_block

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
        {"config_data": config_data, "eta_datetime": eta_datetime, "user_time_hours": user_time_hours},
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
        raw_state, ready_flag = str(res.state), bool(res.ready())
        payload = res.result if ready_flag else None
        resolved_state, resolved_ready = _resolve_study_lifecycle_state(
            raw_state, ready_flag, payload, redis_svc.get_study_metadata(study_id)
        )
        return StudyStatusDTO(
            study_id=study_id,
            state=resolved_state,
            ready=resolved_ready,
            result=str(res.result) if raw_state == "FAILURE" else payload,
        )

    return await asyncio.to_thread(_fetch)


@router.get("/study/{study_id}")
async def get_study_details(study_id: str) -> dict[str, Any]:
    """Gets detailed study status without blocking the FastAPI event loop."""
    return await asyncio.to_thread(_build_study_details_sync, study_id)


@router.get("/study/{study_id}/artifacts/download")
async def download_study_artifact(
    study_id: str,
    path: str = Query("model_weights/best.pt", description="Relative artifact path in MLflow"),
) -> StreamingResponse:
    """Streams a real trained model artifact from MLflow for the given study."""
    def _prepare() -> tuple[Any, str]:
        task_result = AsyncResult(study_id, app=celery_app)
        payload = task_result.result if task_result.ready() else None
        return open_study_artifact_stream(
            study_id, path, redis_svc.get_study_metadata(study_id), payload, get_mlflow_study_info
        )

    stream_iter, filename = await asyncio.to_thread(_prepare)
    return StreamingResponse(
        stream_iter,
        media_type="application/octet-stream",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.post("/study/{study_id}/cancel")
async def cancel_study(study_id: str) -> dict[str, Any]:
    """Cancels a study across Redis (7d TTL), thread-pool managers, and active GPU invokers."""
    return await asyncio.to_thread(_cancel_study_sync, study_id)


@router.get("/tasks", response_model=TasksReportDTO)
async def list_tasks() -> TasksReportDTO:
    """Lists tasks both in Redis queues (including wyolo_gpu_queue & private queues) and running."""
    def _collect_report() -> TasksReportDTO:
        report = TasksReportDTO()
        try:
            client = redis_svc.get_client()
            for q in celery_svc.get_scannable_queues():
                try:
                    length = int(client.llen(q) or 0)
                except Exception:
                    continue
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
