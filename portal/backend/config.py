"""Configuration for the hosted licensing backend FastAPI service."""
from __future__ import annotations

import os
from pathlib import Path

try:  # load portal/backend/.env before reading any setting
    from dotenv import load_dotenv

    load_dotenv(dotenv_path=Path(__file__).resolve().with_name(".env"))
except ImportError:  # pragma: no cover
    pass

APP_ID = "MEETINGS_JIRA_SYNC"

SERVICE_HOST = os.getenv("LICENSING_HOST", "0.0.0.0")
SERVICE_PORT = int(os.getenv("LICENSING_PORT", "9000"))

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
KEY_DIR = BASE_DIR / "keys"

STATE_FILE = DATA_DIR / "state.json"

# On Render, secrets are mounted at /etc/secrets. Use that path if it exists.
RENDER_SECRET_KEY_PATH = Path("/etc/secrets/private_key.pem")
if os.getenv("PRIVATE_KEY_PATH"):
    PRIVATE_KEY_PATH = Path(os.environ["PRIVATE_KEY_PATH"])
elif RENDER_SECRET_KEY_PATH.exists():
    PRIVATE_KEY_PATH = RENDER_SECRET_KEY_PATH
else:
    PRIVATE_KEY_PATH = KEY_DIR / "private_key.pem"

ALLOWED_ORIGINS = [
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "https://meet-jot.vercel.app",
]

# License resets (unbinding a device) allowed per rolling window.
LICENSE_RESET_LIMIT = int(os.getenv("LICENSE_RESET_LIMIT", "3"))
LICENSE_RESET_WINDOW_DAYS = int(os.getenv("LICENSE_RESET_WINDOW_DAYS", "30"))


# Outgoing email (password reset codes). Gmail: smtp.gmail.com:587 + App Password.
SMTP_HOST = os.getenv("SMTP_HOST", "smtp.gmail.com").strip()
SMTP_PORT = int(os.getenv("SMTP_PORT", "587") or "587")
SMTP_USER = os.getenv("SMTP_USER", "").strip()
SMTP_PASSWORD = os.getenv("SMTP_PASSWORD", "").replace(" ", "")  # Gmail shows app passwords with spaces
SMTP_FROM = os.getenv("SMTP_FROM", "").strip()
SMTP_FROM_NAME = os.getenv("SMTP_FROM_NAME", "MeetJot").strip() or "MeetJot"
SMTP_TIMEOUT_S = float(os.getenv("SMTP_TIMEOUT_S", "20") or "20")

# Password reset (6-digit emailed code)
PASSWORD_RESET_CODE_TTL_MINUTES = int(os.getenv("PASSWORD_RESET_CODE_TTL_MINUTES", "15"))
PASSWORD_RESET_MAX_ATTEMPTS = int(os.getenv("PASSWORD_RESET_MAX_ATTEMPTS", "5"))
PASSWORD_RESET_RESEND_COOLDOWN_S = int(os.getenv("PASSWORD_RESET_RESEND_COOLDOWN_S", "60"))


def is_production() -> bool:
    env = (os.getenv("ENV") or os.getenv("APP_ENV") or "").strip().lower()
    return env == "production" or bool(os.getenv("RENDER"))


PLAN_DURATIONS = {
    "test_rapid": 300,  # 5 Minutes (in seconds)
    "test_daily": 86400,  # 1 Day
    "monthly": 30 * 86400,  # 30 Days
    "quarterly": 90 * 86400,  # 90 Days
    "biannual": 180 * 86400,  # 180 Days
    "yearly": 365 * 86400,  # 365 Days
}


def ensure_directories() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    KEY_DIR.mkdir(parents=True, exist_ok=True)


ensure_directories()