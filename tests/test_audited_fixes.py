"""Comprehensive unit test suite for NeuralForgeAI API Gateway audited fixes (v1.6.1 / v2.2.5).

Each test in this module validates a specific reliability, routing, or concurrency guarantee
across the NeuralForgeAI FastAPI Gateway, Celery dispatcher, Redis state layer, and CIFS validator:
1. Public vs Private queue routing override protection (stripping leftover debug/private keys).
2. Safe Celery task revocation excluding '-P threads' manager workers to prevent NotImplementedError.
3. Persistent 7-day study cancellation flags and targeted GPU active-trial revocation.
4. Multi-trial lifecycle state resolution keeping 'STARTED' and 'ready=False' during intermediate trials.
5. Non-blocking async study status execution via asyncio.to_thread and dynamic CONTROL_HOST MLflow URLs.
6. Automatic SMB session reset and single-retry reconnection on NAS restart / socket errors.
7. Celery configuration honoring REDIS_URL and enforcing 7-day result_expires and visibility_timeout.
"""

import asyncio
import importlib
import json
import os
import sys
from unittest.mock import MagicMock, call, patch
from fastapi import HTTPException
import pytest

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
API_DIR = os.path.join(ROOT_DIR, "api")
if API_DIR not in sys.path:
    sys.path.insert(0, API_DIR)

from utils.celery_service import CeleryService  # noqa: E402
from utils import cifs_validator  # noqa: E402
from utils.preflight import normalize_fitness_and_routing  # noqa: E402
from utils.redis_service import (  # noqa: E402
    STUDY_CANCEL_TTL_SECONDS,
    TRIAL_CANCEL_TTL_SECONDS,
    RedisService,
)


def test_public_mode_strips_leftover_debug_and_private_routing_keys():
    """Validates that explicit mode='public' strips leftover private worker keys from YAML configs.

    What this test does:
    - Passes a configuration dictionary polluted with leftover 'debug' and 'target_worker_queue'
      keys at both the root level and inside the 'sweeper' section (a common artifact when users
      reuse a private debugging YAML template for a public cluster sweep).
    - Invokes normalize_fitness_and_routing(..., mode='public', worker_name=None, priority='high').

    What this test validates:
    - Neither root 'config_data' nor 'config_data["sweeper"]' retains 'debug' or 'target_worker_queue'.
    - 'sweeper["priority"]' is updated to the requested public priority ('high').
    - The returned routing string is strictly 'public:high' rather than hijacking onto 'private:<node>'.
    """
    polluted_config = {
        "model": "yolo11n.pt",
        "debug": "192.168.1.68",
        "target_worker_queue": "192.168.1.68",
        "train": {"data": "/datasets/AREPO/protesis/data.yaml", "epochs": 10},
        "sweeper": {
            "study_name": "public_sweep_test",
            "debug": "192.168.1.68",
            "target_worker_queue": "192.168.1.68",
            "priority": "low",
        },
    }

    routing = normalize_fitness_and_routing(
        config_data=polluted_config,
        mode="public",
        worker_name=None,
        priority="high",
    )

    assert routing == "public:high"
    assert "debug" not in polluted_config
    assert "target_worker_queue" not in polluted_config
    assert "debug" not in polluted_config["sweeper"]
    assert "target_worker_queue" not in polluted_config["sweeper"]
    assert polluted_config["sweeper"]["priority"] == "high"


def test_private_mode_requires_and_applies_target_worker():
    """Validates that mode='private' enforces worker targeting and rejects missing worker names.

    What this test does:
    - Calls normalize_fitness_and_routing with mode='private' and no worker in form or YAML,
      verifying an HTTP 400 exception is raised.
    - Calls normalize_fitness_and_routing with mode='private' and worker_name='192.168.1.72',
      verifying private routing metadata is injected consistently.

    What this test validates:
    - Private mode never silently falls back to public queues when worker_name is missing.
    - Private mode sets 'debug' and 'target_worker_queue' to the exact target worker queue.
    """
    empty_private_cfg = {"model": "yolo11n.pt", "train": {"data": "/datasets/AREPO/protesis/data.yaml"}}
    with pytest.raises(HTTPException) as exc_info:
        normalize_fitness_and_routing(empty_private_cfg, mode="private", worker_name=None, priority="medium")
    assert exc_info.value.status_code == 400

    valid_private_cfg = {"model": "yolo11n.pt", "train": {"data": "/datasets/AREPO/protesis/data.yaml"}}
    routing = normalize_fitness_and_routing(
        valid_private_cfg, mode="private", worker_name="192.168.1.72", priority="medium"
    )
    assert routing == "private:192.168.1.72"
    assert valid_private_cfg["debug"] == "192.168.1.72"
    assert valid_private_cfg["sweeper"]["debug"] == "192.168.1.72"
    assert valid_private_cfg["sweeper"]["target_worker_queue"] == "192.168.1.72"


def test_safe_revoke_task_excludes_manager_thread_pool_workers():
    """Validates that CeleryService.revoke_task never sends terminate=True to thread-pool managers.

    What this test does:
    - Configures a mocked Celery inspector reporting four active workers:
      1. 'celery@NAS_Train_service' (legacy NAS manager node)
      2. 'celery@neuralforge-manager-6b9f4d8-x2k9p' (Kubernetes thread-pool manager pod)
      3. 'celery@custom-orchestrator' (worker consuming the 'managers' queue)
      4. 'celery@192.168.1.68' and 'celery@192.168.1.72' (GPU invoker workers)
    - Invokes revoke_task('trial-uuid-001', terminate_invokers=True).
    - Also tests the edge case where ONLY manager workers are online and no GPU invokers exist.

    What this test validates:
    - A global revoke(task_id, terminate=False) is always sent first so managers safely mark
      the task revoked without invoking TaskPool.kill_job (which crashes '-P threads').
    - Targeted revoke(task_id, terminate=True, signal='SIGKILL', destination=...) is ONLY sent
      to the non-manager GPU invoker destinations.
    - When zero invoker destinations exist, terminate=True is NOT called at all (preventing
      Celery from treating an empty destination list as a cluster-wide broadcast).
    """
    mock_app = MagicMock()
    mock_inspector = MagicMock()
    mock_inspector.active_queues.return_value = {
        "celery@NAS_Train_service": [{"name": "managers"}],
        "celery@neuralforge-manager-6b9f4d8-x2k9p": [{"name": "managers"}],
        "celery@custom-orchestrator": [{"name": "managers"}],
        "celery@192.168.1.68": [{"name": "gpus_high"}, {"name": "192.168.1.68"}],
        "celery@192.168.1.72": [{"name": "gpus_medium"}, {"name": "192.168.1.72"}],
    }
    mock_app.control.inspect.return_value = mock_inspector

    service = CeleryService(mock_app)
    destinations = service.get_invoker_destinations()
    assert destinations == ["celery@192.168.1.68", "celery@192.168.1.72"]

    service.revoke_task("trial-uuid-001", terminate_invokers=True)
    assert mock_app.control.revoke.call_args_list == [
        call("trial-uuid-001", terminate=False),
        call(
            "trial-uuid-001",
            terminate=True,
            signal="SIGKILL",
            destination=["celery@192.168.1.68", "celery@192.168.1.72"],
        ),
    ]

    # Edge case: only thread-pool manager online -> must NOT emit terminate=True at all
    mock_app.control.revoke.reset_mock()
    mock_inspector.active_queues.return_value = {
        "celery@neuralforge-manager-6b9f4d8-x2k9p": [{"name": "managers"}],
    }
    mock_inspector.active.return_value = {
        "celery@neuralforge-manager-6b9f4d8-x2k9p": [{"id": "study-1", "name": "tasks.manage_study"}],
    }
    service.revoke_task("study-1", terminate_invokers=True)
    assert mock_app.control.revoke.call_args_list == [
        call("study-1", terminate=False),
    ]


def test_cancel_study_sets_7day_ttl_and_revokes_active_gpu_trial():
    """Validates 7-day Redis cancellation persistence and dual study + trial revocation.

    What this test does:
    - Simulates an in-flight study in Redis with 'study:<id>:active_trial' pointing to GPU
      trial task 'gpu-trial-task-777'.
    - Calls study_router._cancel_study_sync('study-uuid-555').

    What this test validates:
    - 'study:<id>:cancel', 'wyolo:study:<id>:cancel', and 'study:<id>:cancelled' are all set to '1'
      with a 7-day TTL (604,800s) so delayed 'start_at' or queued studies stay cancelled.
    - 'task:gpu-trial-task-777:cancel' and 'wyolo:task:gpu-trial-task-777:cancel' are set with
      a 24-hour TTL (86,400s) so the invoker container monitor aborts immediately.
    - The parent study task is revoked with terminate_invokers=False, while the active GPU trial
      task is revoked with terminate_invokers=True.
    """
    import routers.study_router as study_router

    mock_redis_client = MagicMock()
    mock_redis_client.get.return_value = json.dumps(
        {"invoker": "192.168.1.68", "trial_id": "gpu-trial-task-777"}
    ).encode("utf-8")

    with (
        patch.object(study_router.redis_svc, "get_client", return_value=mock_redis_client),
        patch.object(study_router.celery_svc, "revoke_task") as mock_revoke,
    ):
        result = study_router._cancel_study_sync("study-uuid-555")

    assert result["status"] == "Cancellation requested"
    assert result["study_id"] == "study-uuid-555"
    assert result["active_trial_id"] == "gpu-trial-task-777"

    expected_set_calls = [
        call("study:study-uuid-555:cancel", "1", ex=STUDY_CANCEL_TTL_SECONDS),
        call("wyolo:study:study-uuid-555:cancel", "1", ex=STUDY_CANCEL_TTL_SECONDS),
        call("study:study-uuid-555:cancelled", "1", ex=STUDY_CANCEL_TTL_SECONDS),
        call("task:gpu-trial-task-777:cancel", "1", ex=TRIAL_CANCEL_TTL_SECONDS),
        call("wyolo:task:gpu-trial-task-777:cancel", "1", ex=TRIAL_CANCEL_TTL_SECONDS),
    ]
    assert mock_redis_client.set.call_args_list == expected_set_calls
    assert STUDY_CANCEL_TTL_SECONDS == 86400 * 7
    assert TRIAL_CANCEL_TTL_SECONDS == 86400

    assert mock_revoke.call_args_list == [
        call("study-uuid-555", terminate_invokers=False),
        call("gpu-trial-task-777", terminate_invokers=True),
    ]


def test_multi_trial_intermediate_results_keep_started_state_and_ready_false():
    """Validates that intermediate Trial 0 results in Redis do not prematurely mark a study COMPLETED.

    What this test does:
    - Simulates Redis containing 'wyolo:results:user:study-multi:trial-0' (written as soon as Trial 0
      finishes) while Trial 1 of a 5-trial Optuna sweep is still executing ('manage_study' Celery
      task is in state 'STARTED' with ready() == False).
    - Runs the async endpoint study_router.get_study_details('study-multi') with CONTROL_HOST='10.20.30.40'.
    - Subsequently transitions the Celery task to 'SUCCESS' (ready() == True, no active_trial) and
      queries get_study_details('study-multi') again.

    What this test validates:
    - RedisService.get_study_metadata captures 'results_data' without injecting premature
      state='COMPLETED' or ready=True.
    - While Celery manage_study is 'STARTED', 'RUNNING', or 'RETRY', get_study_details returns
      state='STARTED' and ready=False even when intermediate results_data is present in Redis.
    - Fallback MLflow URI dynamically uses CONTROL_HOST ('http://10.20.30.40:23435') instead of
      hardcoded '192.168.10.252'.
    - Once Celery manage_study reaches 'SUCCESS' and no active trial remains, get_study_details
      cleanly marks state='COMPLETED', ready=True, and merges best_value into results_data.
    """
    import routers.study_router as study_router

    # Step 1: Verify RedisService.get_study_metadata does not force COMPLETED on intermediate results
    fake_redis = MagicMock()

    def fake_scan_iter(match: str, count: int = 200):
        if match.startswith("wyolo:results:"):
            return [b"wyolo:results:u1:study-multi:trial-0"]
        return []

    fake_redis.scan_iter.side_effect = fake_scan_iter
    fake_redis.hget.return_value = json.dumps({"accuracy": 0.61, "status": "completed"}).encode("utf-8")

    kv_store = {
        "study:study-multi:config": json.dumps({"sweeper": {"study_name": "multi_sweep", "n_trials": 5}}),
        "study:study-multi:progress": json.dumps({"eta": 180, "completed_trials": 1, "total_trials": 5}),
        "study:study-multi:active_trial": json.dumps({"invoker": "192.168.1.68", "trial_id": "trial-1"}),
    }
    fake_redis.get.side_effect = lambda k: kv_store.get(k)
    fake_redis.smembers.return_value = {b"192.168.1.68"}

    svc = RedisService("redis://localhost:6379/0")
    with patch.object(svc, "get_client", return_value=fake_redis):
        meta = svc.get_study_metadata("study-multi")

    assert "state" not in meta
    assert "ready" not in meta
    assert meta["results_data"]["accuracy"] == 0.61
    assert meta["completed_trials"] == 1
    assert meta["total_trials"] == 5

    # Step 2: Verify get_study_details keeps state='STARTED' and ready=False while STARTED
    mock_async_result = MagicMock()
    mock_async_result.state = "STARTED"
    mock_async_result.ready.return_value = False

    captured_mlflow_urls: list[str] = []

    def fake_mlflow_info(study_name: str, base_url: str | None = None):
        captured_mlflow_urls.append(str(base_url))
        return {
            "experiment_id": "42",
            "run_id": "run-abc",
            "url": f"{base_url}/#/experiments/42/runs/run-abc",
            "metrics": {"metrics/mAP50B": 0.61},
        }

    with (
        patch.dict(os.environ, {"CONTROL_HOST": "10.20.30.40"}, clear=False),
        patch("routers.study_router.AsyncResult", return_value=mock_async_result),
        patch.object(study_router.redis_svc, "get_study_metadata", return_value=dict(meta)),
        patch("routers.study_router.get_mlflow_study_info", side_effect=fake_mlflow_info),
    ):
        os.environ.pop("MLFLOW_TRACKING_URI", None)
        running_resp = asyncio.run(study_router.get_study_details("study-multi"))

    assert running_resp["state"] == "STARTED"
    assert running_resp["ready"] is False
    assert running_resp["completed_trials"] == 1
    assert running_resp["total_trials"] == 5
    assert captured_mlflow_urls[-1] == "http://10.20.30.40:23435"

    # Step 3: Verify study transitions to COMPLETED and ready=True once all trials finish
    finished_meta = {
        "config": {"sweeper": {"study_name": "multi_sweep", "n_trials": 5}},
        "results_data": {"accuracy": 0.61, "status": "completed"},
        "completed_trials": 5,
        "total_trials": 5,
    }
    mock_async_result.state = "SUCCESS"
    mock_async_result.ready.return_value = True
    mock_async_result.result = {"status": "COMPLETED", "best_value": 0.84}

    with (
        patch("routers.study_router.AsyncResult", return_value=mock_async_result),
        patch.object(study_router.redis_svc, "get_study_metadata", return_value=finished_meta),
        patch("routers.study_router.get_mlflow_study_info", side_effect=fake_mlflow_info),
    ):
        done_resp = asyncio.run(study_router.get_study_details("study-multi"))

    assert done_resp["state"] == "COMPLETED"
    assert done_resp["ready"] is True
    assert done_resp["results_data"]["best_value"] == 0.84
    assert done_resp["results_data"]["fitness"] == 0.84


def test_cifs_validator_reconnects_once_on_smb_session_error():
    """Validates automatic SMB session reset and single retry after NAS restart or connection drop.

    What this test does:
    - Pre-sets cifs_validator._session_initialized = True to simulate an API pod with a stale
      SMB connection after the NAS storage server restarts.
    - Configures smbclient.stat to raise ConnectionResetError('Session was closed') on the first
      attempt and return a valid stat object (st_size=2048) on the retry attempt.
    - Also verifies that a standard FileNotFoundError does NOT trigger spurious session resets.

    What this test validates:
    - cifs_validator resets _session_initialized = False, clears smbclient connection cache,
      re-registers the SMB session once, and succeeds transparently without pod restarts.
    - Missing files (FileNotFoundError) immediately report valid=False without reconnecting.
    """
    cifs_validator._session_initialized = True
    stat_ok = MagicMock()
    stat_ok.st_size = 2048

    with (
        patch("utils.cifs_validator.smbclient.ClientConfig") as _mock_cfg,
        patch("utils.cifs_validator.smbclient.register_session") as mock_register,
        patch("utils.cifs_validator.smbclient.reset_connection_cache") as mock_reset_cache,
        patch(
            "utils.cifs_validator.smbclient.stat",
            side_effect=[ConnectionResetError("SMB session closed by peer"), stat_ok],
        ) as mock_stat,
    ):
        result = cifs_validator.validate_dataset_cifs(
            "/datasets/AREPO/protesis/data.yaml", host="192.168.10.252", port=23449
        )

    assert result["valid"] is True
    assert result["size_bytes"] == 2048
    assert mock_reset_cache.call_count == 1
    assert mock_register.call_count == 1
    assert mock_stat.call_count == 2

    # Missing file should NOT trigger SMB session reset
    cifs_validator._session_initialized = True
    with (
        patch("utils.cifs_validator.smbclient.register_session") as mock_register_missing,
        patch(
            "utils.cifs_validator.smbclient.stat",
            side_effect=FileNotFoundError("[Errno 2] No such file or directory"),
        ),
        patch("utils.cifs_validator.find_similar_dataset_suggestions", return_value=[]),
    ):
        missing_res = cifs_validator.validate_dataset_cifs(
            "/datasets/AREPO/missing/data.yaml", host="192.168.10.252", port=23449
        )

    assert missing_res["valid"] is False
    assert mock_register_missing.call_count == 0


def test_celery_config_respects_redis_url_and_7day_visibility_and_expiry():
    """Validates Celery broker configuration, 7-day result expiry, and 7-day visibility timeout.

    What this test does:
    - Reloads the real celery_config module with an explicit REDIS_URL environment variable,
      and again with only CONTROL_HOST set.

    What this test validates:
    - Explicit REDIS_URL takes precedence over CONTROL_HOST.
    - Fallback derives 'redis://<CONTROL_HOST>:23437/0' when REDIS_URL is absent.
    - 'result_expires' is 604,800s (7 days) and 'broker_transport_options.visibility_timeout'
      is 604,800s (7 days), preventing API Celery clients from resetting Redis visibility_timeout
      to 1 hour and requeuing long-running GPU trials.
    """
    saved_mod = sys.modules.pop("celery_config", None)
    try:
        with patch.dict(
            os.environ,
            {"REDIS_URL": "redis://custom-redis.internal:6380/2", "CONTROL_HOST": "10.0.0.1"},
            clear=False,
        ):
            cfg_mod = importlib.import_module("celery_config")
            assert cfg_mod.REDIS_URL == "redis://custom-redis.internal:6380/2"
            assert cfg_mod.celery_settings["result_expires"] == 604800
            assert cfg_mod.celery_settings["broker_transport_options"]["visibility_timeout"] == 604800

        sys.modules.pop("celery_config", None)
        with patch.dict(os.environ, {"CONTROL_HOST": "10.99.88.77"}, clear=False):
            os.environ.pop("REDIS_URL", None)
            cfg_fallback = importlib.import_module("celery_config")
            assert cfg_fallback.REDIS_URL == "redis://10.99.88.77:23437/0"
    finally:
        if saved_mod is not None:
            sys.modules["celery_config"] = saved_mod
