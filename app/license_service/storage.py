"""Local filesystem storage helpers for the offline licensing service.

The signed license document lives inside onboarding.json (shared with the
Electron app). Writes merge into the existing file and are atomic so that the
user's other settings are never lost.
"""
from __future__ import annotations

import json
import os
import tempfile
from pathlib import Path
from typing import Any, Dict, Optional

from . import config
from .config import DATA_DIR  # noqa: F401  (re-exported for callers)

# Keys owned by the license service inside onboarding.json.
LICENSE_KEYS = ("license_id", "fingerprint", "issued_at", "expires_at", "features", "signature", "license_token")


def _license_file() -> Path:
    return config.LICENSE_FILE


# Backwards compatible module attribute (read-only use).
LICENSE_FILE = config.LICENSE_FILE


def _read_json(path: Path) -> Optional[Dict[str, Any]]:
    try:
        content = path.read_text(encoding="utf-8-sig")
    except (FileNotFoundError, OSError):
        return None
    if not content.strip():
        return None
    try:
        data = json.loads(content)
    except json.JSONDecodeError:
        return None
    return data if isinstance(data, dict) else None


def _atomic_write_json(path: Path, data: Dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=path.name + ".", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(data, handle, indent=2)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def save_license(data: Dict[str, Any]) -> None:
    """Merge the license fields into onboarding.json (other keys preserved)."""
    path = _license_file()
    existing = _read_json(path) or {}
    existing.update(data)
    _atomic_write_json(path, existing)


def load_license() -> Optional[Dict[str, Any]]:
    return _read_json(_license_file())


def delete_license() -> None:
    """Remove only the license fields; keep the user's other onboarding settings.

    Only called for an explicit user reset (DELETE /license, --reset), never on a
    validation failure.
    """
    path = _license_file()
    data = _read_json(path)
    if data is None:
        # Missing or unreadable file: nothing to strip, never destroy user data.
        return
    for key in LICENSE_KEYS:
        data.pop(key, None)
    data["isActivated"] = False
    data["licenseId"] = None
    _atomic_write_json(path, data)
