"""Time parsing and training duration normalization utilities."""

from datetime import datetime, timedelta, timezone
import os
from typing import Any, Optional
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


def get_cluster_timezone() -> Any:
    """Resolves the configured cluster timezone (defaulting to Europe/Madrid).

    Returns:
        Any: ZoneInfo instance for TZ or UTC fallback if zone data is absent.
    """
    tz_name = os.getenv("TZ", "Europe/Madrid")
    try:
        return ZoneInfo(tz_name)
    except ZoneInfoNotFoundError:
        return timezone.utc


def parse_scheduled_eta(raw_start_at: Any) -> Optional[datetime]:
    """Parses optional scheduled execution time string into a future timezone-aware datetime.

    Naive browser datetime-local strings (YYYY-MM-DDTHH:mm) and HH:MM strings are
    interpreted directly in the cluster timezone (Europe/Madrid) so scheduled start
    times never drift by 1-2 hours relative to UTC containers.

    Args:
        raw_start_at: Time string or ISO datetime representation.

    Returns:
        Optional[datetime]: Target future timezone-aware datetime or None if invalid/past.
    """
    if not raw_start_at or isinstance(raw_start_at, bool):
        return None

    try:
        raw_str = str(raw_start_at).strip()
        if not raw_str:
            return None
        cluster_tz = get_cluster_timezone()
        now_dt = datetime.now(cluster_tz)

        if ":" in raw_str and len(raw_str) <= 8 and "-" not in raw_str:
            parts = raw_str.split(":")
            sh, sm = int(parts[0]), int(parts[1])
            candidate = now_dt.replace(hour=sh, minute=sm, second=0, microsecond=0)
            if candidate <= now_dt:
                candidate += timedelta(days=1)
            return candidate

        normalized_iso = raw_str[:-1] + "+00:00" if raw_str.endswith("Z") else raw_str
        candidate = datetime.fromisoformat(normalized_iso)
        if candidate.tzinfo is None:
            candidate = candidate.replace(tzinfo=cluster_tz)
            if candidate > now_dt:
                return candidate
        else:
            now_with_tz = datetime.now(candidate.tzinfo)
            if candidate > now_with_tz:
                return candidate
    except Exception:
        return None

    return None


def is_eta_in_future(raw_eta: Any) -> bool:
    """Checks whether a stored ISO scheduled_eta string is still in the future.

    Args:
        raw_eta: Stored ISO datetime string from Redis.

    Returns:
        bool: True if raw_eta parses to a datetime strictly in the future.
    """
    return parse_scheduled_eta(raw_eta) is not None


def normalize_train_time(train_block: Any) -> tuple[dict[str, Any], Optional[float]]:
    """Normalizes optional train.time in hours.

    Args:
        train_block: Dictionary or object under 'train' section of config.

    Returns:
        tuple[dict[str, Any], Optional[float]]: Updated train block and parsed hours.
    """
    if not isinstance(train_block, dict):
        return {}, None

    user_time_hours: Optional[float] = None
    raw_time = train_block.get("time")
    if raw_time is not None and not isinstance(raw_time, bool):
        try:
            parsed_time = float(raw_time)
            if parsed_time > 0.0:
                user_time_hours = parsed_time
                train_block["time"] = user_time_hours
            else:
                train_block.pop("time", None)
        except (ValueError, TypeError):
            train_block.pop("time", None)
    else:
        train_block.pop("time", None)

    return train_block, user_time_hours
