"""FastAPI application for the hosted licensing backend."""
from __future__ import annotations


import hashlib
import hmac
import os
import secrets
from datetime import datetime, timezone, timedelta
from pathlib import Path
from typing import Any, Dict, List, Tuple
from uuid import uuid4

from fastapi import Depends, FastAPI, Header, HTTPException, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

from .config import (
    ALLOWED_ORIGINS,
    APP_ID,
    PASSWORD_RESET_CODE_TTL_MINUTES,
    PASSWORD_RESET_MAX_ATTEMPTS,
    PASSWORD_RESET_RESEND_COOLDOWN_S,
    SERVICE_HOST,
    SERVICE_PORT,
)
from .crypto import sign_payload, signed_payload, verify_signature
from .fingerprint import match_details
from .keygen import ensure_keys
from .schemas import (
    ActivationRequest,
    AuthResponse,
    DashboardResponse,
    ForgotPasswordRequest,
    LicenseInfo,
    LicenseTokenResponse,
    LoginRequest,
    RegisterRequest,
    ResetPasswordRequest,
    ResetRequest,
)
from .security import (
    PasswordHash,
    create_session,
    hash_password,
    resolve_session,
    revoke_sessions_for_user,
    verify_password,
)
from .mailer import MailerError, send_password_reset_code, smtp_configured

from .tokens import encode_license_document, parse_system_token
from . import database as db

ensure_keys()

# Initialize database indexes. If the database is unreachable at startup, keep serving:
# routes that need it fail per request, and /health still answers.
try:
    db.init_db()
except Exception as exc:  # pragma: no cover - depends on the environment
    print(f"[db] init_db failed at startup: {exc}")

# Base directory for downloads
DOWNLOADS_DIR = Path(__file__).parent / "downloads"

app = FastAPI(title="Licensing Backend", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_origin_regex=os.getenv("ALLOWED_ORIGIN_REGEX", r"^(http://(localhost|127\.0\.0\.1):\d+|https://.+\.vercel\.app|https://meetjot\.onrender\.com)$"),
    allow_methods=["*"],
    allow_headers=["*"],
)


def _canonical_license_response(record: Dict[str, Any]) -> LicenseInfo:
    """Convert database license record to LicenseInfo schema."""
    issued_at = record.get("issued_at")
    expires_at = record.get("expires_at")
    
    # Handle datetime objects from PostgreSQL
    if isinstance(issued_at, datetime):
        issued_at = issued_at
    elif isinstance(issued_at, str):
        issued_at = datetime.fromisoformat(issued_at)
    else:
        issued_at = datetime.now(timezone.utc)
    
    if isinstance(expires_at, datetime):
        expires_at = expires_at
    elif isinstance(expires_at, str) and expires_at:
        expires_at = datetime.fromisoformat(expires_at)
    else:
        expires_at = None
    
    return LicenseInfo(
        license_id=record["license_id"],
        license_type=record.get("license_type"),
        features=record.get("features", []),
        fingerprint=record.get("fingerprint"),
        issued_at=issued_at,
        expires_at=expires_at,
    )


def _find_user_by_id(user_id: str) -> Dict[str, Any]:
    """Find user by ID from database."""
    user = db.get_user_by_id(user_id)
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="unknown_user")
    return user


def _find_user_by_email(email: str) -> Dict[str, Any] | None:
    """Find user by email from database."""
    return db.get_user_by_email(email)


def _find_license(license_id: str, user_id: str) -> Dict[str, Any]:
    """Find license by ID and user from database."""
    license_data = db.get_license_by_id(license_id, user_id)
    if not license_data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="license_not_found")
    return license_data


def _first_license_for_user(user_id: str) -> Dict[str, Any]:
    """Get first license for user from database."""
    licenses = db.get_licenses_by_user(user_id)
    if not licenses:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="no_license_available")
    return licenses[0]


def _extract_token(authorization: str | None) -> str:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="missing_credentials")
    return authorization.split(" ", 1)[1]


def _auth_context(authorization: str = Header(..., alias="Authorization")) -> Dict[str, Any]:
    """Validate session and return user data."""
    token = _extract_token(authorization)
    user_id = resolve_session(token)
    if not user_id:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="session_invalid")
    user = _find_user_by_id(user_id)
    return user


@app.get("/health")
def health() -> Dict[str, str]:
    return {"status": "ok"}


@app.get("/api/download/installer")
async def download_installer(request: Request) -> StreamingResponse:
    """Download endpoint for the desktop installer executable - streams byte by byte."""
    installer_path = DOWNLOADS_DIR / "offline_license_service.exe"
    
    if not installer_path.exists():
        print(f"[download] ERROR: Installer not found at {installer_path}")
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Installer not available")
    
    # Log the download request
    client_ip = request.client.host if request.client else "unknown"
    user_agent = request.headers.get("user-agent", "unknown")
    file_size = installer_path.stat().st_size
    print(f"[download] Streaming installer ({file_size:,} bytes) to IP: {client_ip}")
    print(f"[download] User-Agent: {user_agent}")
    
    def iterfile():
        """Generator to stream file in chunks."""
        chunk_size = 8192  # 8KB chunks
        with open(installer_path, mode="rb") as file:
            while chunk := file.read(chunk_size):
                yield chunk
    
    return StreamingResponse(
        iterfile(),
        media_type="application/octet-stream",
        headers={
            "Content-Length": str(file_size)
        }
    )


@app.get("/health")
def health() -> Dict[str, str]:
    return {"status": "ok", "app_id": APP_ID}


@app.get("/plans")
def get_plans() -> Dict[str, Any]:
    """Get available subscription plans."""
    from .config import PLAN_DURATIONS
    
    plans = {}
    for plan_id, duration_seconds in PLAN_DURATIONS.items():
        # Convert seconds to human-readable format
        if duration_seconds < 3600:  # Less than an hour
            duration_display = f"{duration_seconds // 60} minutes"
        elif duration_seconds < 86400:  # Less than a day
            duration_display = f"{duration_seconds // 3600} hours"
        else:  # Days
            duration_display = f"{duration_seconds // 86400} days"
        
        plans[plan_id] = {
            "duration_seconds": duration_seconds,
            "duration_display": duration_display
        }
    
    return {"plans": plans}



@app.post("/auth/register", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
def register(body: RegisterRequest) -> AuthResponse:
    """Register a new user with email/password and create a license."""
    from .config import PLAN_DURATIONS
    
    # Check if email already exists
    if _find_user_by_email(body.email):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="email_in_use")

    # Validate plan_id
    if body.plan_id not in PLAN_DURATIONS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, 
            detail=f"invalid_plan_id. Valid plans: {', '.join(PLAN_DURATIONS.keys())}"
        )

    # Create user
    password_hash = hash_password(body.password).encode()
    user_id = uuid4().hex
    
    try:
        db.create_user(user_id, body.email, password_hash)
    except Exception as e:
        db.log_db(f"Registration error: {e}")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="registration_failed")

    # Calculate expiration based on plan
    plan_duration_seconds = PLAN_DURATIONS[body.plan_id]
    expires_at = datetime.now(timezone.utc) + timedelta(seconds=plan_duration_seconds)

    # Create license for user with expiration
    license_id = db.generate_license_id()
    try:
        db.create_license(
            license_id=license_id,
            user_id=user_id,
            license_type=body.plan_id,
            features=["basic_sync"],
            expires_at=expires_at
        )
    except Exception as e:
        db.log_db(f"License creation error: {e}")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="license_creation_failed")

    # Create session
    token = create_session(user_id)
    return AuthResponse(token=token)


@app.post("/auth/login", response_model=AuthResponse)
def login(body: LoginRequest) -> AuthResponse:
    """Login with email and password."""
    user = _find_user_by_email(body.email)
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="invalid_credentials")

    stored_hash = PasswordHash.decode(user["hashed_password"])
    if not verify_password(body.password, stored_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="invalid_credentials")

    token = create_session(user["user_id"])
    return AuthResponse(token=token)


def _hash_reset_code(code: str, salt: str) -> str:
    return hashlib.sha256(f"{salt}:{code}".encode("utf-8")).hexdigest()


def _as_utc(value: Any) -> datetime | None:
    if not isinstance(value, datetime):
        return None
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


@app.post("/auth/forgot-password")
def forgot_password(body: ForgotPasswordRequest) -> Dict[str, Any]:
    """Email a 6-digit reset code. The response is the same whether or not the
    email is registered, so the endpoint cannot be used to discover accounts."""
    if not smtp_configured():
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="email_not_configured")

    email = str(body.email)
    now = datetime.now(timezone.utc)

    existing = db.get_password_reset(email)
    created = _as_utc(existing.get("created_at")) if existing else None
    if created and (now - created).total_seconds() < PASSWORD_RESET_RESEND_COOLDOWN_S:
        wait = int(PASSWORD_RESET_RESEND_COOLDOWN_S - (now - created).total_seconds()) + 1
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail=f"please_wait:{wait}")

    code = f"{secrets.randbelow(1_000_000):06d}"
    salt = secrets.token_hex(16)
    expires_at = now + timedelta(minutes=PASSWORD_RESET_CODE_TTL_MINUTES)
    # A record is stored even for unknown emails (with a code nobody receives) so
    # cooldown and error behaviour are identical for registered and unknown emails.
    db.upsert_password_reset(email, f"{salt}${_hash_reset_code(code, salt)}", now, expires_at)

    if _find_user_by_email(email):
        try:
            send_password_reset_code(email, code, PASSWORD_RESET_CODE_TTL_MINUTES)
        except MailerError as exc:
            db.delete_password_reset(email)
            db.log_db(f"Password reset email failed: {exc}")
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail="email_send_failed")

    return {
        "status": "sent",
        "expires_in_seconds": PASSWORD_RESET_CODE_TTL_MINUTES * 60,
        "resend_after_seconds": PASSWORD_RESET_RESEND_COOLDOWN_S,
    }


@app.post("/auth/reset-password", response_model=AuthResponse)
def reset_password(body: ResetPasswordRequest) -> AuthResponse:
    """Verify the emailed code, set the new password, sign out every other
    session and return a fresh session token."""
    email = str(body.email)
    now = datetime.now(timezone.utc)

    record = db.consume_password_reset_attempt(email, PASSWORD_RESET_MAX_ATTEMPTS)
    if not record:
        if db.get_password_reset(email):  # attempts exhausted
            db.delete_password_reset(email)
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="too_many_attempts")
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="invalid_or_expired_code")

    expires_at = _as_utc(record.get("expires_at"))
    if not expires_at or now >= expires_at:
        db.delete_password_reset(email)
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="invalid_or_expired_code")

    salt, _, expected = str(record.get("code_hash", "")).partition("$")
    user = _find_user_by_email(email)
    if not user or not expected or not hmac.compare_digest(_hash_reset_code(body.code, salt), expected):
        remaining = PASSWORD_RESET_MAX_ATTEMPTS - int(record.get("attempts", PASSWORD_RESET_MAX_ATTEMPTS))
        if remaining <= 0:
            db.delete_password_reset(email)
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="too_many_attempts")
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"invalid_code:{remaining}")

    db.update_user_password(user["user_id"], hash_password(body.new_password).encode())
    db.delete_password_reset(email)
    revoke_sessions_for_user(user["user_id"])
    return AuthResponse(token=create_session(user["user_id"]))


@app.get("/dashboard", response_model=DashboardResponse)
def dashboard(user: Dict[str, Any] = Depends(_auth_context)) -> DashboardResponse:
    """Get user dashboard with licenses."""
    licenses = db.get_licenses_by_user(user["user_id"])
    license_info_list = [_canonical_license_response(lic) for lic in licenses]
    return DashboardResponse(email=user["email"], licenses=license_info_list)


@app.post("/license/activate", response_model=LicenseTokenResponse)
def activate_license(
    body: ActivationRequest,
    user: Dict[str, Any] = Depends(_auth_context),
) -> LicenseTokenResponse:
    """Activate a license with system fingerprint."""
    system_payload = parse_system_token(body.system_token)
    fingerprint = system_payload["fingerprint"]

    fingerprint_components = fingerprint.get("components") or {}

    # Get license
    if body.license_id:
        license_record = _find_license(body.license_id, user["user_id"])
    else:
        license_record = _first_license_for_user(user["user_id"])

    # Never issue a key that the desktop app would immediately reject as expired.
    record_expiry = license_record.get("expires_at")
    if isinstance(record_expiry, str) and record_expiry:
        try:
            record_expiry = datetime.fromisoformat(record_expiry)
        except ValueError:
            record_expiry = None
    if isinstance(record_expiry, datetime):
        if record_expiry.tzinfo is None:
            record_expiry = record_expiry.replace(tzinfo=timezone.utc)
        if record_expiry <= datetime.now(timezone.utc):
            raise HTTPException(
                status_code=status.HTTP_402_PAYMENT_REQUIRED,
                detail={
                    "error": "license_expired",
                    "message": f"This license expired on {record_expiry.strftime('%d %b %Y')}. "
                               "No activation key was issued.",
                    "expires_at": record_expiry.isoformat(),
                },
            )

    # Check fingerprint match
    bound_fp = license_record.get("fingerprint")
    match_score = 1.0

    # Check if device is already registered to another user
    fingerprint_hash = fingerprint.get("hash")
    if fingerprint_hash:
        existing_owner_email = db.get_license_owner_by_fingerprint(fingerprint_hash)
        if existing_owner_email and existing_owner_email != user["email"]:
            # Redact email: ex****le@g****l.com
            try:
                local_part, domain_part = existing_owner_email.split("@", 1)
                domain_name, tld = domain_part.rsplit(".", 1) if "." in domain_part else (domain_part, "")
                
                # Redact local part (keep first 2 chars if length > 3, else keep 1)
                if len(local_part) > 3:
                    redacted_local = f"{local_part[:2]}****{local_part[-2:]}"
                else:
                    redacted_local = f"{local_part[0]}****"
                
                # Redact domain name
                if len(domain_name) > 2:
                    redacted_domain = f"{domain_name[0]}****{domain_name[-1]}"
                else:
                    redacted_domain = f"{domain_name[0]}****"
                    
                redacted_email = f"{redacted_local}@{redacted_domain}.{tld}"
            except ValueError:
                redacted_email = "******@******.***"

            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={
                    "error": "device_already_registered",
                    "message": f"This device is already registered under email: {redacted_email}",
                    "registered_email": redacted_email
                }
            )
    
    if bound_fp:
        details = match_details(bound_fp, fingerprint)
        match_score = float(details["score"])
        if not details["ok"]:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="license_bound_to_other_machine")

    # Update license fingerprint
    db.update_license_fingerprint(license_record["license_id"], fingerprint, match_score)
    
    # Create system record
    system_id = uuid4().hex
    try:
        db.create_system(
            system_id=system_id,
            license_id=license_record["license_id"],
            system_uuid=str(fingerprint_components.get("system_uuid") or ""),
            disk_serial=str(fingerprint_components.get("disk_serial") or ""),
            mac_address=str(fingerprint_components.get("mac_address") or ""),
            cpu_info=str(fingerprint_components.get("cpu_info") or ""),
            os_install_id=str(fingerprint_components.get("os_install_id") or ""),
            fingerprint_hash=str(fingerprint.get("hash") or ""),
        )
    except Exception as e:
        db.log_db(f"System record creation warning: {e}")
        # Continue even if system record fails

    # Get updated license
    license_record = db.get_license_by_id(license_record["license_id"])
    
    # Prepare license payload
    issued_at = license_record.get("issued_at")
    if isinstance(issued_at, datetime):
        issued_at_iso = issued_at.isoformat()
    else:
        issued_at_iso = datetime.now(timezone.utc).isoformat()

    # Use the expiry date stored in the database (set at registration time).
    # This ensures the portal website and the app always show the same date.
    # Do NOT recalculate from now() here — that would give a different date
    # every time the user activates, diverging from what the portal shows.
    db_expires_at = license_record.get("expires_at")
    if isinstance(db_expires_at, datetime):
        # Ensure timezone-aware
        if db_expires_at.tzinfo is None:
            db_expires_at = db_expires_at.replace(tzinfo=timezone.utc)
        expires_at_iso = db_expires_at.isoformat()
    elif isinstance(db_expires_at, str) and db_expires_at:
        expires_at_iso = db_expires_at
    else:
        # Fallback: no expiry stored, calculate from plan (e.g. legacy records)
        from .config import PLAN_DURATIONS
        plan_id = license_record.get("license_type")
        duration_seconds = PLAN_DURATIONS.get(plan_id, 30 * 86400)
        expires_at_iso = (datetime.now(timezone.utc) + timedelta(seconds=duration_seconds)).isoformat()

    payload = {
        "license_id": license_record["license_id"],
        "fingerprint": fingerprint,
        "issued_at": issued_at_iso,
        "expires_at": expires_at_iso,
        "features": license_record.get("features", []),
    }

    signature = sign_payload(payload)
    license_document = {**payload, "signature": signature}
    encoded_token = encode_license_document(license_document)

    return LicenseTokenResponse(
        license_token=encoded_token, 
        license=_canonical_license_response(license_record)
    )


@app.post("/license/reset", response_model=LicenseInfo)
def reset_license(
    body: ResetRequest,
    user: Dict[str, Any] = Depends(_auth_context),
) -> LicenseInfo:
    """Reset license fingerprint to allow reactivation on different machine.

    Limited to LICENSE_RESET_LIMIT resets per rolling LICENSE_RESET_WINDOW_DAYS.
    """
    from .config import LICENSE_RESET_LIMIT, LICENSE_RESET_WINDOW_DAYS

    license_record = _find_license(body.license_id, user["user_id"])

    now = datetime.now(timezone.utc)
    window = timedelta(days=LICENSE_RESET_WINDOW_DAYS)
    if not db.reset_license_fingerprint_limited(
        license_record["license_id"], now, now - window, LICENSE_RESET_LIMIT
    ):
        history = db.get_license_reset_history(license_record["license_id"])
        recent = [h for h in history if h >= now - window]
        next_allowed = (recent[0] + window) if recent else now + window
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=(
                f"Reset limit reached: a license can be reset at most {LICENSE_RESET_LIMIT} times "
                f"per {LICENSE_RESET_WINDOW_DAYS} days. Next reset available after "
                f"{next_allowed.strftime('%Y-%m-%d %H:%M UTC')}."
            ),
            headers={"Retry-After": str(max(1, int((next_allowed - now).total_seconds())))},
        )
    
    # Get updated license
    updated_license = db.get_license_by_id(license_record["license_id"])
    
    return _canonical_license_response(updated_license)


@app.post("/license/renew", response_model=LicenseTokenResponse)
def renew_license(
    body: Dict[str, str],
    request: Request,
) -> LicenseTokenResponse:
    """Re-issue a license token with the subscription's CURRENT expiry from the DB.

    The token must carry a valid signature over the canonical signed fields and
    the license must still be bound to the same device. Renewal never grants time
    by itself; it only propagates the expiry stored server-side.
    """
    import base64
    import json

    token = body.get("license_token")
    if not token or not isinstance(token, str):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="missing_token")

    try:
        padding = "=" * ((4 - len(token) % 4) % 4)
        doc = json.loads(base64.urlsafe_b64decode(token + padding).decode("utf-8"))
        if not isinstance(doc, dict):
            raise ValueError("not an object")
    except Exception:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="invalid_token_format")

    signature = doc.get("signature")
    if not signature:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="missing_signature")
    if not verify_signature(signed_payload(doc), signature):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="invalid_signature")

    license_id = doc.get("license_id")
    fingerprint = doc.get("fingerprint")

    license_record = db.get_license_by_id(license_id) if license_id else None
    if not license_record:
        raise HTTPException(status_code=status.HTTP_402_PAYMENT_REQUIRED, detail="subscription_inactive")

    # The license must still be bound to the device that presents the token
    # (after a portal reset + re-activation elsewhere, the old device can't renew).
    bound_fp = license_record.get("fingerprint")
    if not bound_fp or not isinstance(fingerprint, dict) or not match_details(bound_fp, fingerprint)["ok"]:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="license_bound_to_other_machine")

    now = datetime.now(timezone.utc)
    db_expires_at = license_record.get("expires_at")
    if isinstance(db_expires_at, str) and db_expires_at:
        db_expires_at = datetime.fromisoformat(db_expires_at)
    if isinstance(db_expires_at, datetime):
        if db_expires_at.tzinfo is None:
            db_expires_at = db_expires_at.replace(tzinfo=timezone.utc)
        if db_expires_at <= now:
            raise HTTPException(status_code=status.HTTP_402_PAYMENT_REQUIRED, detail="subscription_expired")
        expires_at_iso = db_expires_at.isoformat()
    else:
        expires_at_iso = None  # lifetime license

    # Canonical signed payload: exactly SIGNED_FIELDS (no extra keys such as plan_id).
    payload = signed_payload({
        "license_id": license_id,
        "fingerprint": fingerprint,
        "issued_at": now.isoformat(),
        "expires_at": expires_at_iso,
        "features": license_record.get("features", []),
    })

    new_signature = sign_payload(payload)
    encoded_token = encode_license_document({**payload, "signature": new_signature})

    return LicenseTokenResponse(
        license_token=encoded_token,
        license=_canonical_license_response(license_record)
    )


def main(argv: List[str] | None = None) -> None:
    import argparse

    parser = argparse.ArgumentParser(description="Licensing backend service entry point.")
    parser.add_argument("--host", default=SERVICE_HOST)
    parser.add_argument("--port", type=int, default=SERVICE_PORT)
    args = parser.parse_args(argv)

    import uvicorn

    uvicorn.run(app, host=args.host, port=args.port, reload=False, log_level="info")


if __name__ == "__main__":
    main()
