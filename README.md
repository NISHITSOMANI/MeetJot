# MeetJot - Privacy-First Meeting Intelligence

**"Don't just meet. Jot it down."**

MeetJot is a revolutionary desktop assistant that transforms chaotic meeting conversations into structured JIRA tickets and Calendar events. Unlike cloud-based solutions, MeetJot runs entirely on your local machine, ensuring complete privacy while providing AI-powered meeting intelligence.

## Key Features

### Privacy-First Architecture
- **Local Storage**: Audio, transcripts and results are stored per meeting under `%APPDATA%\meet-jot\meetings\`.
- **Offline AI**: Transcription and extraction run on your device with local models (downloaded once). No cloud AI APIs or keys. Network is only used for license activation and for Jira/Calendar when you push an item.

### Universal Audio Capture
- **Dual-Stream Recording**: Captures microphone input AND system output (WASAPI loopback) as separate tracks, streamed to disk while recording (crash-safe).
- **Platform Agnostic**: Works with Zoom, Teams, Google Meet, Discord, or any active audio source.
- **Processing after the meeting**: Transcription and analysis start when you stop recording (not live).

### Dual-Agent AI System
- **Listener Agent**:
  - Transcription with **faster-whisper `small.en`** (English, CPU int8) and voice-activity detection.
  - Speakers: the microphone track is you (your profile name), the system-audio track is "Remote". Speaker bleed from your speakers into the mic is removed.
- **Decision Agent**:
  - A local LLM (**Qwen2.5-3B-Instruct via Ollama**) extracts tasks, decisions and follow-up meetings as schema-validated JSON. Every item cites the transcript line it came from; negated, hypothetical and ungrounded items are dropped.
  - Dates ("by Friday", "next Tuesday at 3pm") are resolved relative to the meeting start in your timezone.
  - Falls back to a rule-based extractor if Ollama is not available.
  - You review every item before anything is created in Jira or Google Calendar.

### Smart Integrations
- **JIRA Cloud**: Automatically create Bug reports and Tasks from meeting context.
- **Google Calendar**: Schedule follow-ups based on verbal agreements.
- **Extensible Architecture**: Designed to easily add more integrations.

### Secure Licensing Portal
- **Hardware Fingerprinting**: Licenses are bound to specific devices (UUID, Disk Serial, MAC).
- **Management Dashboard**: Web-based portal to manage active licenses and devices.
- **MongoDB Backend**: Robust session and license tracking.

---

## Technical Architecture

MeetJot is composed of two main ecosystems: the **Desktop Application** and the **Web Portal**.

### 1. The Desktop Application (`/app`)
The core user experience, built with **Electron** and **React**.

- **Frontend**: React-based UI for recording controls, transcript viewing, and settings.
- **Main Process**: Electron node process managing window state and system tray.
- **Local Services**:
  - `audio_service`: Handles low-level audio capture.
  - `license_service`: Validates licenses locally against the Portal.
  - `jira_service` & `calendar_service`: Python bridges for external API interactions.

### 2. The AI Engine (`/modules`)
The brain of MeetJot, running as independent agents.

- **Listener Agent**: Listens to audio streams and produces raw transcripts.
- **Decision Agent**: Consumes transcripts to generate structured outputs (JSON).

### 3. The Web Portal (`/portal`)
A full-stack web application for license management.

- **Backend**: **FastAPI** service using **MongoDB** for persistence. Handles user auth, license generation, and hardware fingerprint validations.
- **Frontend**: **React** dashboard for users to view their license status and download the desktop installer.

---

## Installation & Setup

### Prerequisites
- Windows 10/11, Node.js (v18+), Python **3.11** (64-bit)
- [Ollama](https://ollama.com) (for the local LLM)
- **For integrations**: an Atlassian API token (Jira) and, for Google Calendar, a Desktop OAuth client (`GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` in `app/.env`)

### Desktop App Setup (development)

1.  **Python environment** (the app uses `.venv` in the repo root automatically; override with `PYTHON_BIN`):
    ```bash
    cd MeetJot
    python -m venv .venv
    .venv\Scripts\python.exe -m pip install -r requirements.txt
    ```

2.  **Local models** (one-time download, then offline):
    ```bash
    .venv\Scripts\python.exe -c "from faster_whisper import download_model; download_model('small.en', output_dir='models/faster-whisper-small.en')"
    ollama pull qwen2.5:3b-instruct
    ```

3.  **Node dependencies and run**:
    ```bash
    cd app
    npm install
    npm start
    ```
    On startup the app checks the Python environment and logs problems to `%APPDATA%\meet-jot\startup_debug.log` (tray → Open Logs).

### Windows installer and releases

Every push to `main` that changes `app/`, `modules/` or the build scripts runs
[`.github/workflows/release.yml`](.github/workflows/release.yml). It builds a self-contained
installer (bundled Python 3.11, the AI agents and the Whisper model), smoke-tests it, and
publishes it as the latest GitHub Release. The portal's Download button always serves
`https://github.com/NISHITSOMANI/MeetJot/releases/latest/download/MeetJot-Setup.exe`.

- Build locally: `python scripts/build_installer.py --version 1.0.0` → `app/dist/MeetJot-Setup.exe`
- Test a build: `python scripts/smoke_test_installer.py app/dist/win-unpacked/resources`
- Ollama is not bundled: the app shows an "Install Ollama" notice and downloads `qwen2.5:3b-instruct` once Ollama is installed.
- Google Calendar in installed builds needs the repository secrets `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` (a Google OAuth "Desktop app" client).

### Portal deployment (Vercel)

The portal (React site + FastAPI backend) is one Vercel project, `meet-jot`, with root directory
`portal/`: the site is served from `/` and the backend from `/api` (see [`portal/vercel.json`](portal/vercel.json)
and [`portal/api/index.py`](portal/api/index.py)). Pushes to `main` that change `portal/` redeploy it.
Production environment variables: `MONGODB_URI` (or `MONGO_URI`), `PRIVATE_KEY_PEM` (license signing key
matching the public key in `app/license_service/crypto_utils.py`), `SMTP_USER`, `SMTP_PASSWORD`.

### Portal Setup (local development)

1.  **Backend**:
    ```bash
    cd portal/backend
    # Copy env example
    cp .env.example .env
    # Install dependencies
    pip install -r requirements.txt
    # Run server
    python -m app
    ```

    **Forgot password** emails a 6-digit code (valid 15 min, 5 attempts, 60 s resend cooldown) through SMTP. With Gmail, enable 2-Step Verification, create an App Password at https://myaccount.google.com/apppasswords and set `SMTP_USER` / `SMTP_PASSWORD` in `portal/backend/.env`. Until then the portal answers "email not configured".

2.  **Frontend**:
    ```bash
    cd portal/frontend
    npm install
    npm run dev
    ```

---

## Usage Guide

### First Time Setup
1.  **Launch MeetJot**.
2.  **Activate License**: Log in via the Portal to generate/retrieve your license key.
3.  **Configure Integrations**: Enter your API keys in the Settings menu.

### During a Meeting
1.  **Start Recording**: Click the record button or use the system tray icon.
2.  **Speak Naturally**: Both your microphone and the call audio are recorded.
3.  **Stop & Process**: When you stop, the meeting is transcribed and analyzed in the background (progress is shown on the dashboard; you can cancel or re-process).

### Review & Action
1.  **Review items**: Each item shows its owner, due date, confidence band and the transcript quote it came from.
2.  **Send**: Create the Jira issue or Calendar event per item (each item can only be sent once).

---

## Documentation

Additional design and operations notes live in [`docs/`](docs/): [Codebase analysis](docs/CODEBASE_ANALYSIS.md), [Cookbook](docs/COOKBOOK.md), [Delivery](docs/DELIVERY.md), [Licensing](docs/LICENSING.md), [Routing system](docs/ROUTING_SYSTEM.md), [Audit report](docs/AUDIT_REPORT.md).

---

## Team

**MeetJot** is built by a passionate team of AI engineers and productivity enthusiasts from **[LJIET]**:

- **[Nishit Somani]**: AI Engineering and Optimization
- **[Vedant Hingu]**: Database Architecture and Engineering
- **[Neel Patel]**: Frontend and Tool Control
- **[Utsav Mistry]**: Backend Implementation and Architecture

---

*MeetJot - Where AI serves as your capable meeting assistant, not your surveillance system.*
