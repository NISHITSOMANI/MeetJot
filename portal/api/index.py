"""Vercel entry point: serves the portal backend (portal/backend) under /api.

Vercel routes /api/* here (see portal/vercel.json). The backend's routes are
defined without the /api prefix (/auth/login, /license/activate, ...), so the
backend is mounted at /api. The second mount answers un-prefixed paths too, in
case the platform forwards the rewritten path instead of the original one.
"""
from __future__ import annotations

import sys
from pathlib import Path

PORTAL_DIR = Path(__file__).resolve().parent.parent
if str(PORTAL_DIR) not in sys.path:
    sys.path.insert(0, str(PORTAL_DIR))

from fastapi import FastAPI  # noqa: E402

from backend.app import app as backend_app  # noqa: E402

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.mount("/api", backend_app)
app.mount("/", backend_app)
