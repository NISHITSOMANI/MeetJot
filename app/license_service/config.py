"""Configuration for the local offline licensing FastAPI service."""
from __future__ import annotations

import os
from pathlib import Path

APP_ID = "MEETINGS_JIRA_SYNC"

SERVICE_HOST = os.getenv("LOCAL_LICENSE_HOST", "127.0.0.1")
SERVICE_PORT = int(os.getenv("LOCAL_LICENSE_PORT", "12100"))

# Backend Portal URL (used only for background license renewal)
PORTAL_BACKEND_URL = os.getenv("PORTAL_BACKEND_URL", "https://meet-jot.vercel.app/api")

BASE_DIR = Path(__file__).resolve().parent
# Directory for service state such as last_run.dat (clock-rollback detection).
DATA_DIR = Path(os.getenv("MEETJOT_LICENSE_DATA_DIR") or (BASE_DIR / "data"))
KEY_DIR = BASE_DIR / "keys"


def _default_user_data_dir() -> Path:
    appdata = os.getenv("APPDATA")
    if appdata:
        return Path(appdata) / "meet-jot"
    return Path.home() / "AppData" / "Roaming" / "meet-jot"


# Electron userData directory (%APPDATA%\meet-jot). Audio output must live under it.
USER_DATA_DIR = Path(os.getenv("MEETJOT_USERDATA_DIR") or _default_user_data_dir())

# The signed license document is stored inside onboarding.json (shared with the
# Electron app). Overridable for tests / diagnostics.
LICENSE_FILE = Path(os.getenv("MEETJOT_LICENSE_FILE") or (USER_DATA_DIR / "onboarding.json"))

# Shared secret passed by the Electron main process for each launch. When unset
# (manual dev run) authentication of mutating/audio routes is disabled.
SERVICE_TOKEN_ENV = "MEETJOT_SERVICE_TOKEN"
SERVICE_TOKEN_HEADER = "X-MeetJot-Token"

# The renderer is a file:// page (webSecurity disabled) and the main process
# uses Node http, so neither needs CORS. Only local dev servers are allowed.
ALLOWED_ORIGINS = [
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:12000",
    "http://127.0.0.1:12000",
]


def ensure_directories() -> None:
    """Create required folders if they do not exist."""

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    KEY_DIR.mkdir(parents=True, exist_ok=True)


ensure_directories()
