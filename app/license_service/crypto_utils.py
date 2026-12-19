"""RSA signature utilities for offline license verification."""
from __future__ import annotations

import base64
import json
import os
import sys
from functools import lru_cache

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa


# --- EMBEDDED PUBLIC KEY ---
# This key is used to verify signatures from the Portal Backend.
# It is embedded directly to prevent file tampering or missing file issues.
PUBLIC_KEY_PEM = b"""-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA8FKisxdxBVr3VxUIkEK4
iNPNIbZxiKyY2QQUKl/ae6IQP94k/dRxkTseuOd2KNicGVoV7fpsIfDa7hpotmih
m3IKOgkHedpysT+ZQR2AeozTlmjO2EQnBTszC8UFNoIhNfuW8AR8hWiFZ+LTP+IM
z05rKcHAf/ml8pqAKaZLvaJcBf6rPEtpdRaayuXv8vcpgerAmFIhbXJmfqqqAz0P
XWJkVq4lqjC+iEtGD3+N/0H8K83yp+WvgWSscbgYM7lgskKLbQ0xVyILeumZICjv
Nqsw6zYgOfv6p7mCr1eXG/kq/8oyO+fUd76OqcQmr8FvjaRRJK24aYWAM+LAbkLD
WQIDAQAB
-----END PUBLIC KEY-----"""


# The portal signs EXACTLY these keys of the license document (compact JSON,
# sorted keys). Anything else stored next to them (e.g. in onboarding.json) is
# not covered by the signature. portal/backend/crypto.py uses the same list.
SIGNED_FIELDS = ("license_id", "fingerprint", "issued_at", "expires_at", "features")


def signed_payload(document: dict) -> dict:
    """Extract the canonical signed payload from a (raw, unparsed) license document.

    Raw values are used deliberately: re-serialising parsed datetimes would change
    the bytes that were signed.
    """
    return {
        "license_id": document.get("license_id"),
        "fingerprint": document.get("fingerprint"),
        "issued_at": document.get("issued_at"),
        "expires_at": document.get("expires_at"),
        "features": document.get("features", []),
    }


def license_document(document: dict) -> dict:
    """Return only the signed fields plus the signature (what a license token carries)."""
    doc = signed_payload(document)
    doc["signature"] = document.get("signature")
    return doc


def _canonicalize_payload(payload: dict) -> bytes:
    """Return a canonical JSON representation for signing/verification."""
    return json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")


DEV_PUBLIC_KEY_ENV = "MEETJOT_LICENSE_PUBLIC_KEY_PATH"


def _dev_public_key_path() -> str | None:
    """Local-testing override: trust a locally generated portal key.

    Honoured ONLY when running from Python source (never in the frozen/packaged
    service), so it cannot be used to forge licenses for an installed app.
    """
    path = os.getenv(DEV_PUBLIC_KEY_ENV, "").strip()
    if not path or getattr(sys, "frozen", False) or os.getenv("MEETJOT_PACKAGED") == "1":
        return None
    return path


@lru_cache(maxsize=1)
def load_public_key() -> rsa.RSAPublicKey | None:
    """Load the license verification key (embedded production key by default).

    Returns the loaded key object, or None if loading fails.
    """
    dev_path = _dev_public_key_path()
    if dev_path:
        try:
            with open(dev_path, "rb") as fh:
                data = fh.read()
            if b"PRIVATE KEY" in data:  # allow pointing at the portal's private key file
                key = serialization.load_pem_private_key(data, password=None).public_key()
            else:
                key = serialization.load_pem_public_key(data)
            print(f"[license_service] WARNING: DEV MODE - trusting local license key from {dev_path} "
                  f"({DEV_PUBLIC_KEY_ENV}). Production licenses will NOT verify.", file=sys.stderr)
            return key  # type: ignore[return-value]
        except Exception as exc:
            print(f"[license_service] CRITICAL: could not load {DEV_PUBLIC_KEY_ENV}={dev_path}: {exc}", file=sys.stderr)
            return None
    try:
        return serialization.load_pem_public_key(PUBLIC_KEY_PEM)  # type: ignore[return-value]
    except Exception as exc:
        print(f"[license_service] CRITICAL: Could not load embedded public key: {exc}")
        return None


def verify_signature(payload: dict, signature_b64: str) -> bool:
    """Verify license signature using the embedded public key."""
    public_key = load_public_key()
    
    if public_key is None:
        print("[license_service] Signature verification failed (key load error)")
        return False
    
    if not isinstance(signature_b64, str) or not signature_b64:
        return False

    try:
        signature = base64.b64decode(signature_b64, validate=True)
        message = _canonicalize_payload(payload)

        public_key.verify(signature, message, padding.PKCS1v15(), hashes.SHA256())
        # print("[license_service] verify_signature: signature verification succeeded") 
        # Commented out success log to reduce noise, enable if debugging
        return True
    except Exception as exc:  # noqa: BLE001
        print(f"[license_service] verify_signature: verification failed: {exc}")
        return False
