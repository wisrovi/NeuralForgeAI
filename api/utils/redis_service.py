"""Redis service and cache helper module backed by corporate wredis."""

import json
from typing import Any, Optional
from urllib.parse import urlparse
from wredis.hash import RedisHashManager

STUDY_CANCEL_TTL_SECONDS: int = 86400 * 7  # 7 days
TRIAL_CANCEL_TTL_SECONDS: int = 86400  # 24 hours


def _decode_val(raw_val: Any) -> str:
    """Decodes bytes or scalar Redis values into a UTF-8 string."""
    return raw_val.decode("utf-8") if isinstance(raw_val, bytes) else str(raw_val)


class RedisService:
    """Helper service managing Redis connections and state persistence via wredis."""

    def __init__(self, broker_url: str) -> None:
        """Initializes RedisService with target broker URL."""
        self.broker_url = broker_url

    def get_client(self) -> Any:
        """Creates a wredis-backed Redis client instance with bounded socket timeouts."""
        parsed = urlparse(self.broker_url)
        host = parsed.hostname or "localhost"
        port = parsed.port or 6379
        db_str = (parsed.path or "/0").lstrip("/")
        db = int(db_str) if db_str.isdigit() else 0
        hm = RedisHashManager(host=host, port=port, db=db, verbose=False)
        conn_kwargs = hm.redis_client.connection_pool.connection_kwargs
        conn_kwargs["socket_connect_timeout"] = 2.0
        conn_kwargs["socket_timeout"] = 2.0
        if parsed.password:
            conn_kwargs["password"] = parsed.password
        return hm.redis_client

    def persist_study_metadata(
        self,
        study_id: str,
        config_data: dict[str, Any],
        eta_datetime: Optional[Any],
        user_time_hours: Optional[float],
    ) -> None:
        """Persists initial study config and scheduled ETA in Redis."""
        try:
            ref_hours = user_time_hours if user_time_hours is not None else 12.0
            redis_ttl = max(86400, int(ref_hours * 3600 * 2))
            client = self.get_client()
            client.set(f"study:{study_id}:config", json.dumps(config_data), ex=redis_ttl)
            if eta_datetime:
                client.set(f"study:{study_id}:scheduled_eta", eta_datetime.isoformat(), ex=redis_ttl)
                client.set(f"study:{study_id}:status", "SCHEDULED", ex=redis_ttl)
        except Exception:
            pass

    def cancel_study(self, study_id: str) -> Optional[str]:
        """Persists 7-day cancellation flags for a study and any active GPU trial."""
        client = self.get_client()
        client.set(f"study:{study_id}:cancel", "1", ex=STUDY_CANCEL_TTL_SECONDS)
        client.set(f"wyolo:study:{study_id}:cancel", "1", ex=STUDY_CANCEL_TTL_SECONDS)
        client.set(f"study:{study_id}:cancelled", "1", ex=STUDY_CANCEL_TTL_SECONDS)

        trial_task_id: Optional[str] = None
        active_trial_raw = client.get(f"study:{study_id}:active_trial")
        if active_trial_raw:
            try:
                active_trial = json.loads(active_trial_raw)
                if isinstance(active_trial, dict):
                    raw_tid = active_trial.get("trial_id") or active_trial.get("task_id") or active_trial.get("id")
                    if raw_tid:
                        trial_task_id = str(raw_tid)
                        client.set(f"task:{trial_task_id}:cancel", "1", ex=TRIAL_CANCEL_TTL_SECONDS)
                        client.set(f"wyolo:task:{trial_task_id}:cancel", "1", ex=TRIAL_CANCEL_TTL_SECONDS)
            except Exception:
                pass
        return trial_task_id

    def request_study_cancel(self, study_id: str) -> Optional[str]:
        """Backward-compatible alias delegating to cancel_study."""
        return self.cancel_study(study_id)

    def get_study_metadata(self, study_id: str) -> dict[str, Any]:
        """Gathers study telemetry, scheduling status, errors, and trial artifacts from Redis."""
        meta: dict[str, Any] = {}
        try:
            client = self.get_client()
            for key in client.scan_iter(match=f"wyolo:request:*:{study_id}:*", count=200):
                raw = client.hget(key, "config")
                if raw:
                    meta["config"] = json.loads(raw)
            for key in client.scan_iter(match=f"wyolo:results:*:{study_id}:*", count=200):
                raw = client.hget(key, "results")
                if raw:
                    meta["results_data"] = json.loads(raw)
            for key in client.scan_iter(match=f"wyolo:errors:*:{study_id}:*", count=200):
                raw = client.hget(key, "error")
                if raw:
                    meta["error_data"] = json.loads(raw)

            if (
                client.get(f"study:{study_id}:cancel")
                or client.get(f"wyolo:study:{study_id}:cancel")
                or client.get(f"study:{study_id}:cancelled")
            ):
                meta["cancelled"] = True

            config_raw = client.get(f"study:{study_id}:config")
            if config_raw:
                meta["config"] = json.loads(config_raw)

            scheduled_eta_raw = client.get(f"study:{study_id}:scheduled_eta")
            if scheduled_eta_raw:
                meta["scheduled_eta"] = _decode_val(scheduled_eta_raw)

            status_raw = client.get(f"study:{study_id}:status")
            if status_raw:
                meta["status"] = _decode_val(status_raw)

            study_err_raw = client.get(f"study:{study_id}:error")
            if study_err_raw:
                decoded_err = _decode_val(study_err_raw)
                try:
                    parsed_err: Any = json.loads(decoded_err)
                except Exception:
                    parsed_err = decoded_err
                meta["study_error"] = parsed_err
                if "error_data" not in meta:
                    meta["error_data"] = parsed_err

            progress_raw = client.get(f"study:{study_id}:progress")
            if progress_raw:
                progress = json.loads(progress_raw)
                meta["eta"] = progress.get("eta")
                meta["completed_trials"] = progress.get("completed_trials")
                meta["total_trials"] = progress.get("total_trials")

            active_trial_raw = client.get(f"study:{study_id}:active_trial")
            if active_trial_raw:
                active_trial = json.loads(active_trial_raw)
                meta["active_trial"] = active_trial
                meta["active_worker"] = active_trial.get("invoker")
            else:
                recorded_invoker = client.get(f"study:{study_id}:invoker")
                if recorded_invoker:
                    meta["active_worker"] = _decode_val(recorded_invoker)

            all_invokers_set = client.smembers(f"study:{study_id}:all_invokers")
            if all_invokers_set:
                meta["all_invokers"] = [_decode_val(v) for v in all_invokers_set]
        except Exception:
            pass
        return meta

    def get_json(self, key: str, default: Any = None) -> Any:
        """Retrieves and deserializes JSON from a Redis key."""
        data = self.get_client().get(key)
        return json.loads(data) if data else default

    def set_json(self, key: str, value: Any) -> None:
        """Serializes and saves a JSON value to Redis."""
        self.get_client().set(key, json.dumps(value))
