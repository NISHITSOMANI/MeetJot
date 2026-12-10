from __future__ import annotations

import hmac
import json
import logging
import os
import re
import sys
import threading
import urllib.error
import urllib.request
from datetime import datetime, timezone
from typing import Any, Dict, Optional

from fastapi import Depends, FastAPI, Header, HTTPException, status
from fastapi.middleware.cors import CORSMiddleware

from . import config, storage
from .config import APP_ID, ALLOWED_ORIGINS, SERVICE_HOST, SERVICE_PORT
from .crypto_utils import license_document, signed_payload, verify_signature
from .hardware import (
    build_fingerprint,
    collect_component_alternates,
    match_details,
)
from .schemas import Fingerprint, LicenseStatusResponse, LicenseToken
from .tokens import create_system_token, decode_license_token, encode_license_document

logger = logging.getLogger("license_service")

app = FastAPI(title="Offline Licensing Service", version="0.2.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Status reasons (see CONTRACT.md "License status").
REASON_OK = "ok"
REASON_EXPIRED = "expired"
REASON_HARDWARE = "hardware_mismatch"
REASON_SIGNATURE = "invalid_signature"
REASON_NOT_ACTIVATED = "not_activated"
REASON_CLOCK = "clock_skew"

WARNING_DAYS = 3
RENEWAL_WINDOW_DAYS = 5
CLOCK_SKEW_TOLERANCE_SECONDS = 300


def _log(message: str) -> None:
    print(f"[license_service] {message}", file=sys.stderr, flush=True)


# ---------------------------------------------------------------------------
# Local service authentication
# ---------------------------------------------------------------------------

def _expected_service_token() -> Optional[str]:
    token = os.environ.get(config.SERVICE_TOKEN_ENV)
    return token or None


if not _expected_service_token():
    _log(f"WARNING: {config.SERVICE_TOKEN_ENV} is not set - authentication of /audio/* and "
         "mutating license routes is DISABLED (manual dev run).")


def require_service_token(
    x_meetjot_token: Optional[str] = Header(None, alias=config.SERVICE_TOKEN_HEADER),
) -> None:
    expected = _expected_service_token()
    if expected is None:
        return
    provided = x_meetjot_token or ""
    if not hmac.compare_digest(provided.encode("utf-8"), expected.encode("utf-8")):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="invalid_service_token")


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def ensure_utc(dt: datetime | None) -> datetime | None:
    """Ensure a datetime object is timezone-aware, expressed in UTC."""
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "app_id": APP_ID}


class LicenseValidationError(Exception):
    def __init__(self, reason: str, model: LicenseToken | None = None, detail: str = "") -> None:
        super().__init__(detail or reason)
        self.reason = reason
        self.model = model


class LicenseContext:
    """Validates signed license documents against this machine."""

    def __init__(self) -> None:
        self.fingerprint = build_fingerprint()  # cached per process
        self.fingerprint_model = Fingerprint(**self.fingerprint)
        self.components = self.fingerprint_model.components.model_dump()
        self.hash = self.fingerprint_model.hash
        self.last_match_score: float | None = None
        self.last_match: Dict[str, Any] | None = None
        self.last_fingerprint_hash: str | None = None

    # -- core validation ---------------------------------------------------
    def validate(self, data: Dict[str, Any], *, persist_clock: bool = True) -> LicenseToken:
        """Validate a raw license document. Raises LicenseValidationError.

        Order: parse -> signature -> hardware binding -> clock rollback.
        Expiry is NOT an error here; callers decide based on expires_at.
        """
        if not data or not data.get("signature") or not data.get("license_id"):
            raise LicenseValidationError(REASON_NOT_ACTIVATED)

        try:
            token_keys = LicenseToken.model_fields.keys()
            model = LicenseToken(**{k: v for k, v in data.items() if k in token_keys})
            model.issued_at = ensure_utc(model.issued_at)  # type: ignore[assignment]
            model.expires_at = ensure_utc(model.expires_at)
        except Exception as exc:  # noqa: BLE001
            raise LicenseValidationError(REASON_SIGNATURE, detail=f"malformed license: {exc}") from exc

        # Signature over exactly the canonical signed fields, using RAW values.
        if not verify_signature(signed_payload(data), model.signature):
            raise LicenseValidationError(REASON_SIGNATURE, model)

        details = match_details(
            model.fingerprint.components.model_dump(),
            self.components,
            collect_component_alternates(),
        )
        self.last_match = details
        self.last_match_score = float(details["score"])
        self.last_fingerprint_hash = model.fingerprint.hash
        if not details["ok"]:
            raise LicenseValidationError(
                REASON_HARDWARE, model,
                detail=f"score={details['score']:.2f} matched_weight={details['matched_weight']}",
            )

        self._check_clock(model, persist=persist_clock)
        return model

    def _check_clock(self, model: LicenseToken, *, persist: bool) -> None:
        last_run_file = config.DATA_DIR / "last_run.dat"
        now_ts = datetime.now(timezone.utc).timestamp()
        last_ts: float | None = None
        try:
            if last_run_file.exists():
                last_ts = float.fromhex(last_run_file.read_text().strip())
        except (OSError, ValueError):
            last_ts = None  # corrupted: allow recovery

        if last_ts is not None and now_ts < last_ts - CLOCK_SKEW_TOLERANCE_SECONDS:
            raise LicenseValidationError(REASON_CLOCK, model, detail="system clock moved backwards")

        issued = ensure_utc(model.issued_at)
        if issued is not None and issued.timestamp() - now_ts > 86400:
            # Token issued more than a day "in the future": clock is set back.
            raise LicenseValidationError(REASON_CLOCK, model, detail="license issued in the future")

        if persist:
            try:
                config.DATA_DIR.mkdir(parents=True, exist_ok=True)
                last_run_file.write_text(float(max(now_ts, last_ts or 0.0)).hex())
            except OSError:
                pass

    # -- status ------------------------------------------------------------
    def status_for(self, data: Dict[str, Any] | None, *, persist_clock: bool = True) -> LicenseStatusResponse:
        try:
            model = self.validate(data or {}, persist_clock=persist_clock)
        except LicenseValidationError as err:
            if err.reason != REASON_NOT_ACTIVATED:
                _log(f"license not valid: reason={err.reason} ({err})")
            m = err.model
            return LicenseStatusResponse(
                activated=False,
                expiration=m.expires_at if m else None,
                device_bound=False,
                license_id=(m.license_id if m else (data or {}).get("license_id")) if err.reason != REASON_NOT_ACTIVATED else None,
                features=[],
                fingerprint_hash=self.hash,
                match_score=self.last_match_score if err.reason == REASON_HARDWARE else None,
                removal_status=None if err.reason == REASON_NOT_ACTIVATED else "tampered",
                days_remaining=None,
                renewal_status=None,
                status_reason=err.reason,
            )

        base = dict(
            expiration=model.expires_at,
            device_bound=True,
            license_id=model.license_id,
            features=model.features,
            fingerprint_hash=self.last_fingerprint_hash,
            match_score=self.last_match_score,
        )
        if model.expires_at is None:
            return LicenseStatusResponse(
                activated=True, days_remaining=None, renewal_status="active",
                status_reason=REASON_OK, lifetime=True, **base,
            )

        days_remaining = (model.expires_at - datetime.now(timezone.utc)).total_seconds() / 86400.0
        if days_remaining <= 0:
            return LicenseStatusResponse(
                activated=False, days_remaining=min(days_remaining, -1e-6), renewal_status="expired",
                removal_status="expired", status_reason=REASON_EXPIRED, **base,
            )
        return LicenseStatusResponse(
            activated=True,
            days_remaining=days_remaining,
            renewal_status="warning" if days_remaining < WARNING_DAYS else "active",
            status_reason=REASON_OK,
            **base,
        )

    def load_active_license(self) -> LicenseToken | None:
        """Return the stored license if valid (expired included). Never deletes it."""
        stored = storage.load_license()
        if not stored:
            return None
        try:
            return self.validate(stored)
        except LicenseValidationError:
            return None

    def write_license(self, license_data: Dict[str, Any]) -> LicenseToken:
        model = self.validate(license_data)
        storage.save_license(license_document(license_data))
        return model


def get_context() -> LicenseContext:
    return LicenseContext()


@app.get("/system-token")
def get_system_token() -> Dict[str, Any]:
    token, payload = create_system_token()
    return {
        "token": token,
        "payload": payload.model_dump(),
    }


@app.get("/license/status", response_model=LicenseStatusResponse)
def license_status(context: LicenseContext = Depends(get_context)) -> LicenseStatusResponse:
    # Only a verified signed license document activates. The plain onboarding
    # flag "isActivated" is ignored on purpose.
    return context.status_for(storage.load_license())


_APPLY_ERRORS = {
    REASON_SIGNATURE: "invalid_signature",
    REASON_HARDWARE: "hardware_mismatch",
    REASON_CLOCK: "clock_tamper_detected",
    REASON_NOT_ACTIVATED: "invalid_license_payload",
}


@app.post("/license/apply", response_model=LicenseStatusResponse, dependencies=[Depends(require_service_token)])
def apply_license(body: Dict[str, Any], context: LicenseContext = Depends(get_context)) -> LicenseStatusResponse:
    token = body.get("license_token")
    if not token or not isinstance(token, str):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="missing_license_token")

    try:
        raw_payload = decode_license_token(token)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="invalid_token_encoding") from exc

    document = license_document(raw_payload)
    try:
        model = context.validate(document)
    except LicenseValidationError as err:
        logger.warning("apply_license: rejected reason=%s license_id=%s", err.reason, raw_payload.get("license_id"))
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=_APPLY_ERRORS.get(err.reason, err.reason)) from err

    if model.expires_at is not None and model.expires_at <= datetime.now(timezone.utc):
        # Do not replace whatever is stored with an already-expired token.
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="license_expired")

    storage.save_license(document)
    _log(f"license applied license_id={model.license_id}")
    return context.status_for(document)


@app.delete("/license", dependencies=[Depends(require_service_token)])
def reset_license() -> Dict[str, bool]:
    storage.delete_license()
    return {"reset": True}


# ===== Audio Recording Endpoints =====
from .audio import audio_controller, SOUND_AVAILABLE  # noqa: E402

_PREFIX_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


def _validate_outdir(outdir: Any) -> str:
    """Resolve outdir and require it to live under %APPDATA%\\meet-jot."""
    if not isinstance(outdir, str) or not outdir.strip() or "\x00" in outdir:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="invalid_outdir")
    base = os.path.normcase(os.path.realpath(str(config.USER_DATA_DIR)))
    resolved = os.path.realpath(os.path.abspath(outdir))
    try:
        inside = os.path.commonpath([base, os.path.normcase(resolved)]) == base
    except ValueError:  # different drives
        inside = False
    if not inside:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="outdir_outside_user_data")
    return resolved


def _validate_prefix(prefix: Any, default: Optional[str]) -> Optional[str]:
    if prefix is None:
        return default
    if not isinstance(prefix, str) or not _PREFIX_RE.match(prefix):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="invalid_prefix")
    return prefix


@app.post("/audio/start", dependencies=[Depends(require_service_token)])
def audio_start(body: Dict[str, Any]) -> Dict[str, Any]:
    """Start audio recording (mic + system)."""
    channels = body.get('channels', 1)
    blocksize = body.get('blocksize', 1024)
    kwargs: Dict[str, Any] = {}
    if body.get('outdir'):
        kwargs['outdir'] = _validate_outdir(body.get('outdir'))
        kwargs['prefix'] = _validate_prefix(body.get('prefix'), "audio")
    return audio_controller.start(channels=channels, blocksize=blocksize, **kwargs)


@app.post("/audio/stop", dependencies=[Depends(require_service_token)])
def audio_stop(body: Dict[str, Any]) -> Dict[str, Any]:
    """Stop audio recording and save files."""
    outdir = body.get('outdir')
    outdir = _validate_outdir(outdir) if outdir else None
    prefix = _validate_prefix(body.get('prefix'), None)
    return audio_controller.stop(outdir=outdir, prefix=prefix)


@app.get("/audio/status", dependencies=[Depends(require_service_token)])
def audio_status() -> Dict[str, Any]:
    """Get current recording status."""
    return audio_controller.get_status()


@app.get("/audio/health", dependencies=[Depends(require_service_token)])
def audio_health() -> Dict[str, Any]:
    """Check if audio libraries are available."""
    return {"status": "ok", "sound_available": SOUND_AVAILABLE}


def main(argv: list[str] | None = None) -> None:
    import argparse

    parser = argparse.ArgumentParser(description="Offline licensing service entry point.")
    parser.add_argument("--reset", action="store_true", help="Delete any stored license token and exit.")
    args = parser.parse_args(argv)

    if args.reset:
        storage.delete_license()
        print("License data reset.")
        sys.exit(0)

    import uvicorn

    uvicorn.run(app, host=SERVICE_HOST, port=SERVICE_PORT, reload=False, log_level="info")


# --- Background Renewal Logic ---

def _attempt_renewal(current_token: str) -> bool:
    """Ask the portal to re-issue the license token. Returns True if a newer token was stored."""
    portal_url = f"{config.PORTAL_BACKEND_URL.rstrip('/')}/license/renew"
    _log(f"attempting license renewal against {portal_url}")
    try:
        req = urllib.request.Request(
            portal_url,
            data=json.dumps({"license_token": current_token}).encode("utf-8"),
            headers={"Content-Type": "application/json", "User-Agent": "MeetJot-LicenseService/0.2.0"},
        )
        with urllib.request.urlopen(req, timeout=10) as response:
            body = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        _log(f"renewal refused by portal: HTTP {exc.code}")
        return False
    except Exception as exc:  # noqa: BLE001
        _log(f"renewal failed (offline?): {exc}")
        return False

    new_token = body.get("license_token") if isinstance(body, dict) else None
    if not new_token:
        return False
    try:
        document = license_document(decode_license_token(new_token))
        ctx = LicenseContext()
        new_model = ctx.validate(document)
    except Exception as exc:  # noqa: BLE001
        _log(f"renewed token rejected: {exc}")
        return False

    current = storage.load_license() or {}
    try:
        current_model = ctx.validate(current, persist_clock=False)
        current_exp = current_model.expires_at
    except LicenseValidationError:
        current_exp = None
        current_model = None
    new_exp = new_model.expires_at
    if current_model is not None and current_exp is not None and new_exp is not None and new_exp <= current_exp:
        _log("renewal returned no extension; keeping current license")
        return False
    storage.save_license(document)
    _log("license renewed and stored")
    return True


def _startup_worker() -> None:
    try:
        ctx = LicenseContext()  # warms the hardware fingerprint cache
        data = storage.load_license()
        if not data or not data.get("signature"):
            return
        st = ctx.status_for(data)
        _log(f"startup license status: reason={st.status_reason} days_remaining={st.days_remaining}")
        if st.status_reason not in (REASON_OK, REASON_EXPIRED) or st.days_remaining is None:
            return
        if st.days_remaining < RENEWAL_WINDOW_DAYS:
            _attempt_renewal(encode_license_document(data))
    except Exception as exc:  # noqa: BLE001
        _log(f"startup check failed: {exc}")


@app.on_event("startup")
def startup_check() -> None:
    """Warm the fingerprint cache and renew near-expiry licenses without blocking startup."""
    if os.environ.get("MEETJOT_LICENSE_SKIP_STARTUP") == "1":
        return
    threading.Thread(target=_startup_worker, name="license-startup", daemon=True).start()


if __name__ == "__main__":
    main()
