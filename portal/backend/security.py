"""Security helpers for the licensing backend."""
from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Optional

# Import database module instead of storage
from . import database as db

_ITERATIONS = 390000
_KEY_LENGTH = 32
_SESSION_TTL = timedelta(hours=4)


@dataclass
class PasswordHash:
    salt: bytes
    hash: bytes

    def encode(self) -> str:
        return base64.urlsafe_b64encode(self.salt + self.hash).decode("ascii")

    @classmethod
    def decode(cls, value: str) -> "PasswordHash":
        data = base64.urlsafe_b64decode(value.encode("ascii"))
        return cls(salt=data[:16], hash=data[16:])


def hash_password(password: str) -> PasswordHash:
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, _ITERATIONS, dklen=_KEY_LENGTH)
    return PasswordHash(salt=salt, hash=digest)


def verify_password(password: str, stored: PasswordHash) -> bool:
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), stored.salt, _ITERATIONS, dklen=_KEY_LENGTH)
    return hmac.compare_digest(digest, stored.hash)


def _session_key(token: str) -> str:
    """Sessions are stored by SHA-256 of the bearer token, never the token itself."""
    return "sha256:" + hashlib.sha256(token.encode("utf-8")).hexdigest()


def create_session(user_id: str) -> str:
    token = secrets.token_urlsafe(32)
    now = datetime.now(timezone.utc)
    db.create_session(_session_key(token), user_id, now)
    return token


def resolve_session(token: str) -> Optional[str]:
    if not token or len(token) > 512:
        return None
    session = db.get_session(_session_key(token))
    if not session:
        return None

    # Check expiry manually as a safeguard (in case TTL hasn't run yet)
    created_at = session.get("created_at")
    if not created_at:
        return None

    if isinstance(created_at, str):
        try:
            created_at = datetime.fromisoformat(created_at)
        except ValueError:
            return None

    now = datetime.now(timezone.utc)
    if created_at.tzinfo is None:
        created_at = created_at.replace(tzinfo=timezone.utc)

    if now - created_at > _SESSION_TTL:
        return None

    return session["user_id"]


def revoke_sessions_for_user(user_id: str) -> None:
    db.delete_sessions_by_user(user_id)
