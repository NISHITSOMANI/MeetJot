from __future__ import annotations

import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional
import sys
from uuid import uuid4

# Try importing pymongo, warn if missing (development safety)
try:
    from pymongo import MongoClient, ASCENDING, DESCENDING
    from pymongo.errors import DuplicateKeyError
except ImportError:
    print("pymongo not installed. Please install it via requirements.txt")
    sys.exit(1)

import certifi

from dotenv import load_dotenv

load_dotenv(dotenv_path=Path(__file__).resolve().with_name('.env'))

def _get_mongo_uri() -> str:
    # MONGODB_URI is what the Vercel MongoDB Atlas integration sets
    uri = os.getenv("MONGO_URI") or os.getenv("MONGODB_URI") or os.getenv("DATABASE_URL")
    if not uri:
        # Fallback for local dev if not set
        return "mongodb://localhost:27017/meetjot-db"
    return uri

# Fail fast when the database is unreachable (serverless functions have a short time limit).
SERVER_SELECTION_TIMEOUT_MS = int(os.getenv("MONGO_SERVER_SELECTION_TIMEOUT_MS", "8000"))

_client: MongoClient | None = None
_db = None

def get_db():
    global _client, _db
    if _db is not None:
        return _db
    
    uri = _get_mongo_uri()
    try:
        if uri.startswith("mongodb+srv://"):
            _client = MongoClient(
                uri,
                tls=True,
                tlsCAFile=certifi.where(),
                serverSelectionTimeoutMS=SERVER_SELECTION_TIMEOUT_MS,
            )
        else:
            _client = MongoClient(uri, serverSelectionTimeoutMS=SERVER_SELECTION_TIMEOUT_MS)

        # Verify connection
        # _client.admin.command('ping') 
        # Parse db name from URI or use default
        # Database named in the URI path, else "meetjot-db" (Atlas URIs often name none)
        _db = _client.get_default_database(default=os.getenv("MONGO_DB_NAME") or "meetjot-db")
        return _db
    except Exception as e:
        print(f"[db] Connection error: {e}")
        raise

def log_db(message: str) -> None:
    print(f"[db] {message}")

def _utcnow() -> datetime:
    return datetime.now(timezone.utc)

def init_db() -> None:
    """Initialize MongoDB collections and indexes."""
    db = get_db()
    
    # Users indexes
    db.users.create_index("user_id", unique=True)
    db.users.create_index("email", unique=True)
    
    # Licenses indexes
    db.licenses.create_index("license_id", unique=True)
    db.licenses.create_index("user_id")
    # For querying by fingerprint hash inside the object
    db.licenses.create_index("fingerprint.hash")
    
    # Systems indexes
    db.systems.create_index("system_id", unique=True)
    db.systems.create_index("license_id")

    # Sessions indexes (auto-expire after 4 hours = 14400 seconds)
    db.sessions.create_index("token", unique=True)
    db.sessions.create_index("created_at", expireAfterSeconds=14400)

    # Password reset codes (one active code per email; Mongo removes expired ones)
    db.password_resets.create_index("email", unique=True)
    db.password_resets.create_index("expires_at", expireAfterSeconds=0)

    log_db("MongoDB indexes initialized.")

# --- Users ---

def create_user(user_id: str, email: str, hashed_password: bytes) -> None:
    hashed_password_str = (
        hashed_password.decode("utf-8")
        if isinstance(hashed_password, (bytes, bytearray))
        else str(hashed_password)
    )
    db = get_db()
    user_doc = {
        "user_id": user_id,
        "email": email,
        "hashed_password": hashed_password_str,
        "created_at": _utcnow()
    }
    db.users.insert_one(user_doc)

def get_user_by_id(user_id: str) -> Optional[Dict[str, Any]]:
    db = get_db()
    return db.users.find_one({"user_id": user_id}, {"_id": 0})

def get_user_by_email(email: str) -> Optional[Dict[str, Any]]:
    db = get_db()
    return db.users.find_one({"email": email}, {"_id": 0})


def update_user_password(user_id: str, hashed_password: str) -> bool:
    db = get_db()
    result = db.users.update_one(
        {"user_id": user_id},
        {"$set": {"hashed_password": hashed_password, "password_changed_at": _utcnow()}},
    )
    return result.matched_count == 1

# --- Password resets ---

def upsert_password_reset(email: str, code_hash: str, created_at: datetime, expires_at: datetime) -> None:
    """Store the (hashed) active reset code for an email, replacing any previous one."""
    db = get_db()
    db.password_resets.update_one(
        {"email": email},
        {"$set": {"code_hash": code_hash, "created_at": created_at, "expires_at": expires_at, "attempts": 0}},
        upsert=True,
    )


def get_password_reset(email: str) -> Optional[Dict[str, Any]]:
    db = get_db()
    return db.password_resets.find_one({"email": email}, {"_id": 0})


def consume_password_reset_attempt(email: str, max_attempts: int) -> Optional[Dict[str, Any]]:
    """Atomically count one verification attempt. Returns the record (after the
    increment) or None when there is no record or the attempt budget is spent."""
    from pymongo import ReturnDocument

    db = get_db()
    return db.password_resets.find_one_and_update(
        {"email": email, "attempts": {"$lt": max_attempts}},
        {"$inc": {"attempts": 1}},
        projection={"_id": 0},
        return_document=ReturnDocument.AFTER,
    )


def delete_password_reset(email: str) -> None:
    db = get_db()
    db.password_resets.delete_one({"email": email})

# --- Licenses ---

def create_license(
    license_id: str,
    user_id: str,
    license_type: str,
    features: List[str] | None = None,
    expires_at: datetime | None = None,
) -> None:
    db = get_db()
    now = _utcnow()
    
    # Upsert logic to match previous SQL 'ON CONFLICT DO UPDATE' behavior
    update_data = {
        "$set": {
            "user_id": user_id,
            "license_type": license_type,
            "features": features or [],
            "issued_at": now,
            "expires_at": expires_at
        },
        "$setOnInsert": {
            "fingerprint": None,
            "match_score": None
        }
    }
    
    db.licenses.update_one(
        {"license_id": license_id},
        update_data,
        upsert=True
    )

def get_license_by_id(license_id: str, user_id: str | None = None) -> Optional[Dict[str, Any]]:
    db = get_db()
    query = {"license_id": license_id}
    if user_id:
        query["user_id"] = user_id
        
    return db.licenses.find_one(query, {"_id": 0})

def get_licenses_by_user(user_id: str) -> List[Dict[str, Any]]:
    db = get_db()
    cursor = db.licenses.find({"user_id": user_id}, {"_id": 0}).sort("issued_at", DESCENDING)
    return list(cursor)

def update_license_fingerprint(license_id: str, fingerprint: Any, match_score: float) -> None:
    db = get_db()
    db.licenses.update_one(
        {"license_id": license_id},
        {"$set": {"fingerprint": fingerprint, "match_score": float(match_score)}}
    )

def reset_license_fingerprint(license_id: str) -> None:
    db = get_db()
    db.licenses.update_one(
        {"license_id": license_id},
        {"$set": {"fingerprint": None, "match_score": None}}
    )


def reset_license_fingerprint_limited(
    license_id: str,
    now: datetime,
    window_start: datetime,
    max_resets: int,
) -> bool:
    """Unbind the license device if fewer than ``max_resets`` resets happened since
    ``window_start``. Reset timestamps are kept in ``reset_history`` on the license.
    Returns False when the limit is reached (nothing changed)."""
    db = get_db()
    # Drop entries that fell out of the rolling window.
    db.licenses.update_one(
        {"license_id": license_id},
        {"$pull": {"reset_history": {"$lt": window_start}}},
    )
    query: Dict[str, Any] = {"license_id": license_id}
    if max_resets > 0:
        # Atomic: only matches while reset_history has < max_resets entries.
        query[f"reset_history.{max_resets - 1}"] = {"$exists": False}
    else:
        return False
    result = db.licenses.update_one(
        query,
        {
            "$set": {"fingerprint": None, "match_score": None},
            "$push": {"reset_history": now},
        },
    )
    return result.modified_count == 1


def get_license_reset_history(license_id: str) -> List[datetime]:
    db = get_db()
    doc = db.licenses.find_one({"license_id": license_id}, {"_id": 0, "reset_history": 1}) or {}
    history = []
    for item in doc.get("reset_history") or []:
        if isinstance(item, datetime):
            history.append(item if item.tzinfo else item.replace(tzinfo=timezone.utc))
    return sorted(history)

# --- Systems ---

def create_system(
    system_id: str,
    license_id: str,
    system_uuid: str = "",
    disk_serial: str = "",
    mac_address: str = "",
    cpu_info: str = "",
    os_install_id: str = "",
    fingerprint_hash: Any = None,
) -> None:
    db = get_db()
    system_doc = {
        "system_id": system_id,
        "license_id": license_id,
        "system_uuid": system_uuid,
        "disk_serial": disk_serial,
        "mac_address": mac_address,
        "cpu_info": cpu_info,
        "os_install_id": os_install_id,
        "fingerprint_hash": fingerprint_hash,
        "created_at": _utcnow()
    }
    db.systems.insert_one(system_doc)

def get_license_owner_by_fingerprint(fingerprint_hash: str) -> Optional[str]:
    """
    Find the email of the user who owns a license with the given fingerprint hash.
    Mimics:
    SELECT u.email FROM licenses l JOIN users u ... 
    WHERE l.fingerprint->>'hash' = :hash 
    ORDER BY l.issued_at DESC LIMIT 1
    """
    db = get_db()
    # 1. Find the most recent license with this fingerprint hash
    # Note: we assume fingerprint is stored as an object and has a 'hash' field. 
    # The previous code stored it as JSONB. In Mongo it's a subdocument.
    license_doc = db.licenses.find_one(
        {"fingerprint.hash": fingerprint_hash},
        sort=[("issued_at", DESCENDING)]
    )
    
    if not license_doc:
        return None
        
    user_id = license_doc.get("user_id")
    if not user_id:
        return None
        
    # 2. Get the user email
    user_doc = db.users.find_one({"user_id": user_id})
    return user_doc.get("email") if user_doc else None


# --- Sessions ---

def create_session(token: str, user_id: str, created_at: datetime) -> None:
    db = get_db()
    db.sessions.insert_one({
        "token": token,
        "user_id": user_id,
        "created_at": created_at
    })

def get_session(token: str) -> Optional[Dict[str, Any]]:
    db = get_db()
    return db.sessions.find_one({"token": token}, {"_id": 0})

def delete_sessions_by_user(user_id: str) -> None:
    db = get_db()
    db.sessions.delete_many({"user_id": user_id})


# --- Utilities ---

def generate_license_id() -> str:
    """Generate a license ID used for new licenses."""
    return f"LIC-{uuid4().hex[:8].upper()}"
