"""MLflow tracking lookup and artifact streaming utilities."""

import json
import os
import posixpath
from typing import Any, Callable, Iterator, Optional
import urllib.error
import urllib.parse
import urllib.request
from fastapi import HTTPException


def resolve_default_mlflow_uri() -> str:
    """Derives the MLflow Tracking URI from environment variables or CONTROL_HOST.

    Returns:
        str: Base URL of the MLflow tracking server without trailing slash.
    """
    control_host = os.getenv("CONTROL_HOST", "localhost")
    raw_uri = os.getenv("MLFLOW_TRACKING_URI") or f"http://{control_host}:23435"
    return raw_uri.rstrip("/")


def get_mlflow_study_info(study_name: str, base_url: Optional[str] = None) -> dict[str, Any]:
    """Resolves experiment ID, latest run ID, and real metrics from MLflow Tracking server.

    Args:
        study_name: Target MLflow experiment name.
        base_url: Optional explicit MLflow base URL.

    Returns:
        dict[str, Any]: Dictionary containing experiment_id, run_id, url, and metrics.
    """
    resolved_base_url = (base_url or resolve_default_mlflow_uri()).rstrip("/")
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

                runs_payload = json.dumps(
                    {
                        "experiment_ids": [exp_id],
                        "max_results": 1,
                        "order_by": ["start_time DESC"],
                    }
                ).encode("utf-8")
                runs_req = urllib.request.Request(
                    f"{resolved_base_url}/api/2.0/mlflow/runs/search",
                    data=runs_payload,
                    headers={"Content-Type": "application/json"},
                )
                with urllib.request.urlopen(runs_req, timeout=1.5) as runs_resp:
                    runs_data = json.loads(runs_resp.read().decode())
                    runs_list = runs_data.get("runs", [])
                    if runs_list:
                        run = runs_list[0]
                        run_id = run.get("info", {}).get("run_id")
                        if run_id:
                            info["run_id"] = run_id
                            info["url"] = f"{resolved_base_url}/#/experiments/{exp_id}/runs/{run_id}"
                            raw_metrics = run.get("data", {}).get("metrics", [])
                            info["metrics"] = {
                                m["key"]: m["value"]
                                for m in raw_metrics
                                if "key" in m and "value" in m
                            }
    except Exception:
        pass
    return info


def open_study_artifact_stream(
    study_id: str,
    artifact_path: str,
    meta: dict[str, Any],
    celery_payload: Any,
    mlflow_info_fn: Callable[[str, Optional[str]], dict[str, Any]],
) -> tuple[Iterator[bytes], str]:
    """Resolves a study's MLflow run_id and opens a streaming byte iterator for an artifact.

    Args:
        study_id: UUID of the target study.
        artifact_path: Relative artifact path in MLflow (e.g. 'model_weights/best.pt').
        meta: Study metadata dictionary retrieved from Redis.
        celery_payload: Optional Celery result payload when task is ready.
        mlflow_info_fn: Callable resolving MLflow experiment/run metadata by study name.

    Returns:
        tuple[Iterator[bytes], str]: Streaming chunk iterator and safe download filename.

    Raises:
        HTTPException: 400 on invalid path, or 404 if study run or artifact is missing.
    """
    clean_path = (artifact_path or "").strip().replace("\\", "/").lstrip("/")
    if not clean_path or ".." in clean_path.split("/"):
        raise HTTPException(status_code=400, detail="Invalid artifact path.")

    results_data = meta.get("results_data") if isinstance(meta.get("results_data"), dict) else {}
    payload_dict = celery_payload if isinstance(celery_payload, dict) else {}

    run_id = (
        results_data.get("mlflow_run_id")
        or results_data.get("run_id")
        or meta.get("mlflow_run_id")
        or meta.get("run_id")
        or payload_dict.get("mlflow_run_id")
        or payload_dict.get("run_id")
    )

    mlflow_uri = resolve_default_mlflow_uri()
    if not run_id:
        cfg = meta.get("config") if isinstance(meta.get("config"), dict) else {}
        sweeper_cfg = cfg.get("sweeper") if isinstance(cfg.get("sweeper"), dict) else {}
        study_name = (
            meta.get("study_name")
            or sweeper_cfg.get("study_name")
            or payload_dict.get("study_name")
        )
        if study_name:
            info = mlflow_info_fn(str(study_name), mlflow_uri)
            run_id = info.get("run_id")

    if not run_id:
        raise HTTPException(
            status_code=404,
            detail=f"MLflow run not found for study '{study_id}'.",
        )

    query = urllib.parse.urlencode({"path": clean_path, "run_uuid": str(run_id)})
    artifact_url = f"{mlflow_uri}/get-artifact?{query}"
    req = urllib.request.Request(artifact_url)

    try:
        upstream = urllib.request.urlopen(req, timeout=15.0)
    except urllib.error.HTTPError as http_exc:
        raise HTTPException(
            status_code=404,
            detail=f"Artifact '{clean_path}' not found in MLflow run '{run_id}' (HTTP {http_exc.code}).",
        ) from http_exc
    except Exception as exc:
        raise HTTPException(
            status_code=404,
            detail=f"Artifact '{clean_path}' could not be retrieved for study '{study_id}': {exc}",
        ) from exc

    def _chunk_iterator() -> Iterator[bytes]:
        try:
            while True:
                chunk = upstream.read(65536)
                if not chunk:
                    break
                yield chunk
        finally:
            upstream.close()

    filename = posixpath.basename(clean_path) or "artifact.bin"
    return _chunk_iterator(), filename
