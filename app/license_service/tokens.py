"""Token encoding/decoding helpers for challenge-response flow."""
from __future__ import annotations

import base64
import json
from datetime import datetime, timezone
from typing import Tuple

from .config import APP_ID
from .crypto_utils import license_document
from .hardware import build_fingerprint
from .schemas import SystemToken


def _encode_payload(payload: dict) -> str:
    data = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    return base64.urlsafe_b64encode(data).decode("ascii")


def _decode_payload(token: str) -> dict:
    padding = "=" * ((4 - len(token) % 4) % 4)
    raw = base64.urlsafe_b64decode(token + padding)
    return json.loads(raw.decode("utf-8"))


def create_system_token() -> Tuple[str, SystemToken]:
    fingerprint = build_fingerprint()
    payload = {
        "app_id": APP_ID,
        "fingerprint": fingerprint,
        "timestamp": int(datetime.now(tz=timezone.utc).timestamp()),
    }
    token = _encode_payload(payload)
    model = SystemToken(**payload)
    return token, model


def decode_license_token(token: str) -> dict:
    data = _decode_payload(token.strip())
    if not isinstance(data, dict):
        raise ValueError("license token must decode to a JSON object")
    return data


def encode_license_payload(payload: dict) -> str:
    return _encode_payload(payload)


def encode_license_document(document: dict) -> str:
    """Encode ONLY the signed license fields + signature as a license token.

    Used for renewal: the portal verifies the signature over exactly these
    fields, so unrelated onboarding.json keys must not be included.
    """
    return _encode_payload(license_document(document))
