"""Study lifecycle reconciliation and error serialization helpers."""

import json
from typing import Any, Callable, Optional

from utils.mlflow_service import resolve_default_mlflow_uri
from utils.time_parser import is_eta_in_future


def resolve_study_lifecycle_state(
    celery_state: str,
    celery_ready: bool,
    celery_result: Any,
    meta: dict[str, Any],
) -> tuple[str, bool]:
    """Reconciles Celery manage_study task state with Redis scheduling and multi-trial metadata."""
    redis_status = str(meta.get("status") or "").upper()
    is_cancelled = (
        bool(meta.get("cancelled"))
        or celery_state == "REVOKED"
        or redis_status in ("CANCELLED", "REVOKED")
    )
    if celery_ready and isinstance(celery_result, dict):
        if str(celery_result.get("status", "")).upper() in ("CANCELLED", "REVOKED"):
            is_cancelled = True
    if is_cancelled:
        return "REVOKED", True

    if celery_state in ("STARTED", "RUNNING", "RETRY"):
        return "STARTED", False
    if celery_state == "FAILURE" or redis_status in ("FAILED", "FAILURE"):
        return "FAILURE", True
    if (
        celery_state == "PENDING"
        and redis_status == "SCHEDULED"
        and is_eta_in_future(meta.get("scheduled_eta"))
    ):
        return "SCHEDULED", False

    has_active_trial = bool(meta.get("active_trial"))
    completed_trials = meta.get("completed_trials")
    total_trials = meta.get("total_trials")
    has_more_trials = (
        completed_trials is not None
        and total_trials is not None
        and int(completed_trials) < int(total_trials)
    )

    if celery_state in ("SUCCESS", "COMPLETED"):
        return ("STARTED", False) if has_active_trial else ("COMPLETED", True)
    if has_active_trial or (meta.get("results_data") and has_more_trials):
        return "STARTED", False
    if meta.get("results_data") and not has_active_trial and not has_more_trials:
        return "COMPLETED", True
    if (meta.get("error_data") or meta.get("study_error")) and not meta.get("results_data"):
        return "FAILURE", True

    return celery_state, celery_ready


def populate_study_error_fields(
    response: dict[str, Any],
    celery_state: str,
    celery_payload: Any,
    raw_traceback: Any,
) -> None:
    """Populates error_message, error_data, and traceback on failed studies."""
    resolved_state = str(response.get("state") or "")
    if resolved_state == "COMPLETED" and response.get("results_data"):
        for err_key in ("error_data", "study_error", "error_message", "traceback"):
            response.pop(err_key, None)
        return

    has_error = (
        celery_state == "FAILURE"
        or resolved_state == "FAILURE"
        or bool(response.get("error_data"))
        or bool(response.get("study_error"))
    )
    if not has_error:
        return

    if isinstance(celery_payload, BaseException):
        exc_msg = f"{type(celery_payload).__name__}: {celery_payload}"
        response["error_message"] = exc_msg
        if not response.get("error_data"):
            response["error_data"] = {"error": exc_msg, "type": type(celery_payload).__name__}
    elif isinstance(celery_payload, str) and celery_payload.strip():
        response["error_message"] = celery_payload.strip()
        if not response.get("error_data"):
            response["error_data"] = {"error": celery_payload.strip()}
    elif isinstance(celery_payload, dict) and (
        celery_state == "FAILURE"
        or str(celery_payload.get("status", "")).upper() in ("FAILED", "FAILURE", "ERROR")
    ):
        dict_err = celery_payload.get("error") or celery_payload.get("message") or json.dumps(celery_payload)
        response["error_message"] = str(dict_err)
        if not response.get("error_data"):
            response["error_data"] = celery_payload

    err_data = response.get("error_data")
    if "error_message" not in response and err_data is not None:
        if isinstance(err_data, dict):
            msg = err_data.get("error") or err_data.get("message") or err_data.get("detail") or json.dumps(err_data)
            response["error_message"] = str(msg)
        else:
            response["error_message"] = str(err_data)

    tb_str = raw_traceback if isinstance(raw_traceback, str) and raw_traceback.strip() else None
    if tb_str:
        response["traceback"] = tb_str
    elif isinstance(err_data, dict) and err_data.get("traceback"):
        response["traceback"] = str(err_data["traceback"])
    elif err_data is not None:
        response["traceback"] = err_data if isinstance(err_data, str) else json.dumps(err_data, indent=2)
    elif response.get("error_message"):
        response["traceback"] = str(response["error_message"])


def build_study_details(
    study_id: str,
    celery_app: Any,
    redis_svc: Any,
    async_result_cls: Any,
    mlflow_info_fn: Callable[[str, Optional[str]], dict[str, Any]],
) -> dict[str, Any]:
    """Gathers Celery state, Redis metadata, failure diagnostics, and MLflow telemetry."""
    task_result = async_result_cls(study_id, app=celery_app)
    celery_state = str(task_result.state)
    celery_ready = bool(task_result.ready())
    celery_payload = task_result.result if celery_ready else None

    meta = redis_svc.get_study_metadata(study_id)
    resolved_state, resolved_ready = resolve_study_lifecycle_state(
        celery_state, celery_ready, celery_payload, meta
    )

    response: dict[str, Any] = {"study_id": study_id, **meta, "state": resolved_state, "ready": resolved_ready}
    if "status" in response:
        response["status"] = resolved_state

    if resolved_ready and celery_ready and isinstance(celery_payload, dict):
        response["result"] = celery_payload
        best_val = celery_payload.get("best_value")
        if best_val is not None:
            res_data = response.setdefault("results_data", {})
            if isinstance(res_data, dict):
                best_float = float(best_val)
                final_acc = max(best_float, float(res_data.get("accuracy", 0)))
                res_data["accuracy"] = final_acc
                res_data["fitness"] = final_acc
                res_data["best_value"] = best_float

    study_name = response.get("study_name") or response.get("config", {}).get("sweeper", {}).get("study_name")
    if study_name:
        mlflow_info = mlflow_info_fn(str(study_name), resolve_default_mlflow_uri())
        if mlflow_info.get("url"):
            response["mlflow_url"] = mlflow_info["url"]
            response["mlflow_experiment_id"] = mlflow_info.get("experiment_id")
            response["mlflow_run_id"] = mlflow_info.get("run_id")
            res_dict = response.get("results_data")
            if resolved_ready and resolved_state == "COMPLETED" and isinstance(res_dict, dict):
                res_dict["mlflow_url"] = mlflow_info["url"]
                res_dict["mlflow_experiment_id"] = mlflow_info.get("experiment_id")
                res_dict["mlflow_run_id"] = mlflow_info.get("run_id")
            if mlflow_info.get("metrics"):
                response["real_metrics"] = mlflow_info["metrics"]
                if resolved_ready and resolved_state == "COMPLETED" and isinstance(res_dict, dict):
                    res_dict["real_metrics"] = mlflow_info["metrics"]
                    res_dict.update(mlflow_info["metrics"])

    metrics = response.get("real_metrics", {})
    if any(k in metrics for k in ("metrics/mAP50(B)", "metrics/mAP50B", "val/box_loss")):
        response["current_epoch"] = response.get("current_epoch", 1)

    populate_study_error_fields(response, celery_state, celery_payload, task_result.traceback)
    return response
