# Offline Licensing PyInstaller Packaging Guide

This document explains how to bundle the FastAPI-based offline licensing service
into a standalone Windows executable using PyInstaller.

## Prerequisites

1. **Python environment**
   - Use the same interpreter as the Electron host (or set `PYTHON_BIN`).
   - Ensure `pip` is available.
2. **Install Python dependencies**
   - `python -m pip install -r app/license_service/requirements.txt`
3. **Install build tooling**
   - `python -m pip install pyinstaller`

## One-time setup (optional)

If you plan to run PyInstaller regularly, create a virtual environment to avoid
polluting the global interpreter. Example:

```bash
python -m venv .venv
.venv\Scripts\activate
python -m pip install --upgrade pip
python -m pip install -r app/license_service/requirements.txt
python -m pip install pyinstaller
```

## Build script

The repository includes `scripts/build_license_service.py`, which wraps
PyInstaller with the correct flags and data directory inclusions.

### Script usage

From the repository root:

```bash
python scripts/build_license_service.py
```

Arguments:

- `--onefile`: Produce a single-file executable (default is directory mode).
- `--clean`: Remove previous PyInstaller cache/build artifacts before running.
- `--name NAME`: Override output executable name (default: `offline_license_service`).

### Output layout

Executables and intermediary artifacts are stored under `artifacts/pyinstaller/`:

```
artifacts/
  pyinstaller/
    build/        # PyInstaller working directory
    dist/         # Generated executables
    spec/         # Generated spec files
```

In `--onefile` mode, the final executable lives at:
`artifacts/pyinstaller/dist/offline_license_service.exe`.

In directory mode, PyInstaller creates a folder and places the executable inside
it.

## Manual PyInstaller command

If you prefer to invoke PyInstaller directly:

```bash
pyinstaller app/license_service/__main__.py \
    --name offline_license_service \
    --distpath artifacts/pyinstaller/dist \
    --workpath artifacts/pyinstaller/build \
    --specpath artifacts/pyinstaller/spec \
    --collect-all fastapi \
    --collect-all starlette \
    --collect-all uvicorn \
    --collect-all pydantic \
    --collect-all cryptography \
    --add-data "app/license_service/keys;license_service/keys" \
    --add-data "app/license_service/data;license_service/data" \
    --console
```

Append `--onefile` if you want the single-file distribution.

## Post-build verification

1. Launch the generated executable:
   ```bash
   artifacts\pyinstaller\dist\offline_license_service.exe
   ```
2. Confirm FastAPI starts on `http://127.0.0.1:12100` (override ports with
   `LOCAL_LICENSE_PORT` if needed).
3. Test health endpoint in a browser or with curl:
   ```bash
   curl http://127.0.0.1:12100/health
   ```
4. Validate system token / license apply flows if applicable.

## Deliverable packaging

- Provide the contents of `artifacts/pyinstaller/dist/` to the recipient.
- Include relevant config files (`app/license_service/config.py`) if runtime
  customization is required.
- If distributing alongside the Electron app, ensure the executable is executed
  by your installer or runtime scripts instead of `python -m license_service.app`.

## Troubleshooting

- **Missing modules**: Re-run `pip install -r app/license_service/requirements.txt`.
- **PyInstaller not found**: `python -m pip install pyinstaller`.
- **Runtime failure due to keys**: Ensure `app/license_service/keys/public_key.pem`
  exists before building; the script copies the directory automatically.
- **Antivirus flags executable**: Sign the binary or distribute the directory
  mode build (less common to trigger heuristics).

## Automating delivery

Integrate the build script into your CI/CD pipeline or add an npm script via

## Electron desktop distribution

The Electron shell already bundles the React frontend (built via
`npm run build-client`) and the lightweight local Express server. To produce the
Windows installer that contains both the compiled React UI and the Electron main
process logic:

1. Ensure Node dependencies are installed (`npm install` at repo root).
2. Build the client app: `npm run build-client` (already run automatically by the
   dist script, but safe to pre-build).
3. Run Electron Builder:
   ```bash
   npm run dist
   ```
   This compiles the frontend, packages the backend Express server, and produces
   an installer under `app/dist/` (NSIS executable by default).

The generated installer wraps:

- Compiled React assets in `app/frontend/build/` (copied into the app bundle).
- Electron main process (`app/main.js`) along with the local Express server.
- Node dependencies required for runtime.

### Bundling the offline service executable

1. Run `python scripts/build_license_service.py --onefile`.
   - The helper automatically copies the generated executable into
     `app/backend/bin/`, which is part of the Electron Builder inclusion list.
2. When you later run `npm run dist`, the installer bundles this executable
   alongside the Electron runtime. At launch, `main.js` prefers the packaged exe
   and only falls back to Python if it is missing (useful during development).

## End-user installation flow

For QA or customer delivery, supply **only** the Electron installer generated in
`app/dist/` (`MeetJot <version>.exe`). It already contains the React UI,
Electron shell, Node runtime, and the PyInstaller-built licensing service.

Suggested install/playbook for end users:

1. Run the installer and follow the NSIS progress UI; installation is a single
   flow with progress bar and finish screen.
2. Launch the desktop app (auto-launched when the installer completes unless the
   user unchecks the default option). The app spins up the bundled licensing
   service automatically.
3. The UI shows the device system token. Instruct the user to visit the licensing
   portal, submit the token, and paste the returned license into the app.
4. Activation is stored locally and validated via the bundled service on each
   launch.

## Maintenance checklist before release

- Regenerate RSA keys if required (`python scripts/generate_rsa_keys.py`).
- Verify the offline service executable runs without Python installed.
- Smoke-test the Electron installer on a clean Windows VM.
- Ensure documentation (README, DELIVERY.md) accompanies the build artifacts.
