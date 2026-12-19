"""RSA signing utilities for the licensing backend."""
from __future__ import annotations

import base64
import json
from functools import lru_cache

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa

from .config import read_private_key_bytes


# The license signature covers EXACTLY these keys (compact JSON, sorted keys).
# Must match app/license_service/crypto_utils.py SIGNED_FIELDS.
SIGNED_FIELDS = ("license_id", "fingerprint", "issued_at", "expires_at", "features")


def signed_payload(document: dict) -> dict:
    """Return the canonical signed payload (exactly SIGNED_FIELDS) from a document."""
    return {
        "license_id": document.get("license_id"),
        "fingerprint": document.get("fingerprint"),
        "issued_at": document.get("issued_at"),
        "expires_at": document.get("expires_at"),
        "features": document.get("features", []),
    }


def _canonicalize(payload: dict) -> bytes:
    return json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")


@lru_cache(maxsize=1)
def load_private_key() -> rsa.RSAPrivateKey:
    data = read_private_key_bytes()
    if data is None:
        raise RuntimeError("license signing key is not configured (PRIVATE_KEY_PEM or PRIVATE_KEY_PATH)")
    return serialization.load_pem_private_key(data, password=None)  # type: ignore[return-value]


def sign_payload(payload: dict) -> str:
    key = load_private_key()
    message = _canonicalize(payload)
    signature = key.sign(message, padding.PKCS1v15(), hashes.SHA256())
    return base64.b64encode(signature).decode("ascii")


def verify_signature(payload: dict, signature_b64: str) -> bool:
    """Verify a payload signature using the private key's public component."""
    try:
        key = load_private_key()
        public_key = key.public_key()
        
        signature = base64.b64decode(signature_b64)
        message = _canonicalize(payload)
        
        public_key.verify(signature, message, padding.PKCS1v15(), hashes.SHA256())
        return True
    except Exception:
        return False
