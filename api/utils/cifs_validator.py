"""CIFS Samba dataset validator with fuzzy path suggestion and session reconnection."""

import os
from typing import Any, Dict, List
from loguru import logger
import smbclient

DEFAULT_CONTROL_HOST = os.getenv("CONTROL_HOST", "127.0.0.1")
DEFAULT_CIFS_USER = os.getenv("CIFS_USER", "")
DEFAULT_CIFS_PASS = os.getenv("CIFS_PASS", "")
DEFAULT_CIFS_PORT = int(os.getenv("CIFS_PORT", "23449"))

_session_initialized: bool = False

_SESSION_ERROR_KEYWORDS = (
    "session",
    "connection",
    "closed",
    "reset",
    "broken pipe",
    "timed out",
    "timeout",
    "socket",
    "eof",
    "disconnect",
    "negotiate",
    "transport",
    "expired",
    "tree",
)


def _init_smb_session(host: str = DEFAULT_CONTROL_HOST, port: int = DEFAULT_CIFS_PORT) -> None:
    """Initializes client configuration and registers session for Samba connection."""
    global _session_initialized
    if not _session_initialized:
        try:
            smbclient.ClientConfig().set(
                username=DEFAULT_CIFS_USER,
                password=DEFAULT_CIFS_PASS,
                require_secure_negotiate=False,
            )
            smbclient.register_session(
                host,
                username=DEFAULT_CIFS_USER,
                password=DEFAULT_CIFS_PASS,
                port=port,
                require_signing=False,
                encrypt=False,
            )
            _session_initialized = True
        except Exception as exc:
            logger.warning(f"Could not register persistent SMB session: {exc}")


def _is_smb_session_error(exc: Exception) -> bool:
    """Determines whether an SMB exception indicates a broken or stale session/connection."""
    msg = f"{type(exc).__name__}: {exc}".lower()
    if any(keyword in msg for keyword in _SESSION_ERROR_KEYWORDS):
        return True
    if isinstance(exc, FileNotFoundError) or "no such file" in msg or "0xc0000034" in msg or "0xc000003a" in msg:
        return False
    return True


def _reset_and_reinit_smb_session(host: str = DEFAULT_CONTROL_HOST, port: int = DEFAULT_CIFS_PORT) -> None:
    """Resets cached SMB connection state and establishes a fresh session."""
    global _session_initialized
    _session_initialized = False
    try:
        smbclient.reset_connection_cache()
    except Exception:
        pass
    _init_smb_session(host=host, port=port)


def convert_dataset_path_to_unc(dataset_path: str, host: str = DEFAULT_CONTROL_HOST) -> str:
    r"""Converts POSIX dataset path into Windows UNC path for Samba access.

    Args:
        dataset_path: POSIX path (e.g. /datasets/AREPO/data.yaml or directory).
        host: Host IP or hostname.

    Returns:
        str: Formatted UNC path without trailing backslash.
    """
    clean = dataset_path.strip().rstrip("/\\").replace("/", "\\")
    if clean.startswith("\\datasets\\") or clean == "\\datasets":
        return f"\\\\{host}{clean}"
    if clean.startswith("datasets\\") or clean == "datasets":
        return f"\\\\{host}\\{clean}"
    return f"\\\\{host}\\datasets\\{clean.lstrip(chr(92))}"


def find_similar_dataset_suggestions(
    dataset_path: str,
    host: str = DEFAULT_CONTROL_HOST,
    port: int = DEFAULT_CIFS_PORT,
) -> List[str]:
    """Inspects project directories to find similar existing dataset descriptors."""
    suggestions: List[str] = []
    parts = [p for p in dataset_path.strip().split("/") if p and p != "datasets"]
    if not parts:
        return suggestions

    project = parts[0]
    project_unc = f"\\\\{host}\\datasets\\{project}"
    target_names = [p for p in parts[1:] if not p.endswith((".yaml", ".yml"))]
    target_needle = target_names[-1] if target_names else project

    try:
        try:
            entries = smbclient.listdir(project_unc, port=port)
        except Exception as list_exc:
            if _is_smb_session_error(list_exc):
                _reset_and_reinit_smb_session(host=host, port=port)
                entries = smbclient.listdir(project_unc, port=port)
            else:
                raise
        for entry in entries:
            entry_clean = entry.strip("\\/")
            if target_needle.lower() in entry_clean.lower() or any(
                chunk.lower() in entry_clean.lower() for chunk in target_needle.split("_") if len(chunk) > 2
            ):
                candidate_posix = f"/datasets/{project}/{entry_clean}/data.yaml"
                candidate_unc = convert_dataset_path_to_unc(candidate_posix, host=host)
                try:
                    smbclient.stat(candidate_unc, port=port)
                    suggestions.append(candidate_posix)
                except Exception:
                    continue
    except Exception as exc:
        logger.debug(f"Unable to scan project directory for suggestions: {exc}")

    return suggestions


def validate_dataset_cifs(
    dataset_path: str,
    host: str = DEFAULT_CONTROL_HOST,
    port: int = DEFAULT_CIFS_PORT,
) -> Dict[str, Any]:
    """Validates physical presence of a dataset descriptor or directory on the CIFS share."""
    _init_smb_session(host=host, port=port)
    unc_path = convert_dataset_path_to_unc(dataset_path, host=host)

    try:
        try:
            stat_info = smbclient.stat(unc_path, port=port)
        except Exception as first_exc:
            if _is_smb_session_error(first_exc):
                logger.warning(f"SMB session error detected ({first_exc}); reinitializing SMB session once.")
                _reset_and_reinit_smb_session(host=host, port=port)
                stat_info = smbclient.stat(unc_path, port=port)
            else:
                raise
        return {
            "valid": True,
            "path": dataset_path,
            "size_bytes": stat_info.st_size,
            "error": None,
            "suggestions": [],
        }
    except Exception as exc:
        err_msg = str(exc)
        suggestions = find_similar_dataset_suggestions(dataset_path, host=host, port=port)
        return {
            "valid": False,
            "path": dataset_path,
            "size_bytes": None,
            "error": f"Path '{dataset_path}' not found on shared storage ({err_msg}).",
            "suggestions": suggestions,
        }
