"""Token helpers shared by the licensing backend endpoints."""
from __future__ import annotations

import base64
import json
from typing import Any, Dict

from fastapi import HTTPException, status

from .config import APP_ID
from .fingerprint import validate_fingerprint_payload


def _decode(token: str) -> Dict[str, Any]:
    padding = "=" * ((4 - len(token) % 4) % 4)
    try:
        raw = base64.urlsafe_b64decode(token + padding)
        data = json.loads(raw.decode("utf-8"))
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="invalid_system_token") from exc
    if not isinstance(data, dict):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="invalid_system_token")
    return data


def parse_system_token(token: str) -> Dict[str, Any]:
    payload = _decode(token)
    if payload.get("app_id") != APP_ID:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="app_mismatch")
    fingerprint = payload.get("fingerprint")
    if not fingerprint:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="missing_fingerprint")
    try:
        payload["fingerprint"] = validate_fingerprint_payload(fingerprint)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    return payload


def encode_license_document(payload: Dict[str, Any]) -> str:
    data = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    return base64.urlsafe_b64encode(data).decode("ascii")
