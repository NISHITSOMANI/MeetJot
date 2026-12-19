"""Build the MeetJot Windows installer (app/dist/MeetJot-Setup.exe).

The installer is self-contained except for Ollama (see app/ollama_manager.js):

    resources/app/      Electron main process + the app's Python services (asar disabled)
    resources/python/   standalone CPython 3.11 with app/requirements-runtime.txt installed
    resources/modules/  listener + decision agents
    resources/models/   faster-whisper small.en (speech-to-text model)
    resources/backend/static/  the React UI

Usage (from the repository root):
    python scripts/build_installer.py [--version 1.0.42] [--skip-npm]

Environment (optional):
    GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET   Google Calendar OAuth "Desktop app" client,
                                              written to app/build-config.json for the build.
Used by .github/workflows/release.yml; also runs locally on Windows.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tarfile
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "app"
BUILD = ROOT / "build"
CACHE = BUILD / "cache"
RUNTIME_DIR = BUILD / "python-runtime"
PYTHON_DIR = RUNTIME_DIR / "python"
MODEL_DIR = ROOT / "models" / "faster-whisper-small.en"

# Standalone CPython (https://github.com/astral-sh/python-build-standalone), pinned + verified.
PYTHON_URL = (
    "https://github.com/astral-sh/python-build-standalone/releases/download/20261215/"
    "cpython-3.11.18%2B20261215-x86_64-pc-windows-msvc-install_only.tar.gz"
)
PYTHON_SHA256 = "5a58e2f6b1dae96d8c6494b9d6452ef428498a6513a6097a157a6569f7aeb489"
PYTHON_STAMP = PYTHON_SHA256[:16]

# Imported by the shipped Python code; the build fails if any is missing.
REQUIRED_IMPORTS = [
    "fastapi", "uvicorn", "pydantic", "cryptography", "numpy", "soundcard", "soundfile",
    "faster_whisper", "ctranslate2", "av", "onnxruntime", "httpx", "dateparser", "tzdata",
    "sqlalchemy", "requests", "googleapiclient", "google_auth_oauthlib", "httplib2",
]


def log(msg: str) -> None:
    print(f"[build] {msg}", flush=True)


def run(cmd: list[str], cwd: Path | None = None, env: dict | None = None) -> None:
    log("$ " + " ".join(str(c) for c in cmd))
    # shell=True on Windows so npm/npx (.cmd shims) resolve
    subprocess.run(cmd, cwd=cwd, env=env, check=True, shell=(os.name == "nt" and cmd[0] in ("npm", "npx")))


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def download(url: str, dest: Path, attempts: int = 5) -> None:
    """Download with a read timeout, resuming after stalls (urlretrieve can hang forever)."""
    for attempt in range(1, attempts + 1):
        have = dest.stat().st_size if dest.exists() else 0
        req = urllib.request.Request(url, headers={"Range": f"bytes={have}-"} if have else {})
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                if have and resp.status != 206:  # server ignored the range: start over
                    have = 0
                with dest.open("ab" if have else "wb") as fh:
                    while True:
                        chunk = resp.read(1 << 20)
                        if not chunk:
                            return
                        fh.write(chunk)
        except urllib.error.HTTPError as exc:
            if exc.code == 416:  # range not satisfiable: already complete
                return
            log(f"download attempt {attempt} failed: {exc}")
        except OSError as exc:  # timeouts, resets
            log(f"download attempt {attempt} failed: {exc}")
    raise SystemExit(f"Could not download {url}")


def python_exe() -> Path:
    return PYTHON_DIR / ("python.exe" if os.name == "nt" else "bin/python3")


def ensure_python_runtime() -> None:
    requirements = APP / "requirements-runtime.txt"
    stamp_file = RUNTIME_DIR / "stamp.json"
    wanted = {"python": PYTHON_STAMP, "requirements": sha256(requirements)}
    if python_exe().exists() and stamp_file.exists() and json.loads(stamp_file.read_text()) == wanted:
        log("Python runtime is up to date")
        return

    CACHE.mkdir(parents=True, exist_ok=True)
    archive = CACHE / f"python-{PYTHON_STAMP}.tar.gz"
    if not archive.exists() or sha256(archive) != PYTHON_SHA256:
        log(f"Downloading standalone Python from {PYTHON_URL}")
        tmp = archive.with_suffix(".part")
        download(PYTHON_URL, tmp)
        if sha256(tmp) != PYTHON_SHA256:
            tmp.unlink(missing_ok=True)
            raise SystemExit("Python download failed its SHA-256 check")
        tmp.replace(archive)

    if RUNTIME_DIR.exists():
        shutil.rmtree(RUNTIME_DIR)
    RUNTIME_DIR.mkdir(parents=True)
    log("Extracting Python runtime")
    with tarfile.open(archive) as tar:
        tar.extractall(RUNTIME_DIR, filter="data")  # archive holds a top-level python/ folder

    py = str(python_exe())
    run([py, "-m", "pip", "install", "--no-warn-script-location", "--disable-pip-version-check",
         "--no-cache-dir", "-r", str(requirements)])
    # Drop pip's own bytecode caches and Windows launcher scripts that hold absolute paths
    for pycache in PYTHON_DIR.rglob("__pycache__"):
        shutil.rmtree(pycache, ignore_errors=True)
    stamp_file.write_text(json.dumps(wanted))


def verify_python_runtime() -> None:
    code = (
        "import importlib, json, sys\n"
        f"mods = {REQUIRED_IMPORTS!r}\n"
        "bad = {}\n"
        "for m in mods:\n"
        "    try:\n"
        "        importlib.import_module(m)\n"
        "    except Exception as e:\n"
        "        bad[m] = repr(e)\n"
        "print(json.dumps({'python': sys.version.split()[0], 'failed': bad}))\n"
        "sys.exit(1 if bad else 0)\n"
    )
    env = {k: v for k, v in os.environ.items() if k not in ("PYTHONPATH", "PYTHONHOME")}
    env["PYTHONNOUSERSITE"] = "1"
    res = subprocess.run([str(python_exe()), "-c", code], capture_output=True, text=True, env=env)
    log(f"Runtime import check: {res.stdout.strip() or res.stderr.strip()}")
    if res.returncode != 0:
        raise SystemExit("Bundled Python is missing packages")


def ensure_model() -> None:
    if all((MODEL_DIR / f).is_file() for f in ("model.bin", "config.json", "tokenizer.json")):
        log(f"Whisper model present: {MODEL_DIR}")
        return
    log("Downloading faster-whisper small.en model")
    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    run([str(python_exe()), "-c",
         "import sys; from faster_whisper import download_model; download_model('small.en', output_dir=sys.argv[1])",
         str(MODEL_DIR)])


def write_build_config() -> None:
    config = {}
    if os.getenv("GOOGLE_CLIENT_ID") and os.getenv("GOOGLE_CLIENT_SECRET"):
        config["googleClientId"] = os.environ["GOOGLE_CLIENT_ID"].strip()
        config["googleClientSecret"] = os.environ["GOOGLE_CLIENT_SECRET"].strip()
        log("Google Calendar OAuth client: included")
    else:
        log("Google Calendar OAuth client: NOT set (Calendar will be unavailable in this build)")
    (APP / "build-config.json").write_text(json.dumps(config, indent=2))


def build_electron(version: str, skip_npm: bool) -> Path:
    if not skip_npm:
        run(["npm", "ci"], cwd=APP / "frontend")
        run(["npm", "ci"], cwd=APP)  # its postinstall re-checks frontend/ (already installed)
    run(["npm", "run", "build-client"], cwd=APP)
    env = dict(os.environ)
    env["CSC_IDENTITY_AUTO_DISCOVERY"] = "false"  # no code-signing certificate
    run(["npx", "electron-builder", "--win", "--x64", "--publish", "never",
         f"-c.extraMetadata.version={version}"], cwd=APP, env=env)
    installer = APP / "dist" / "MeetJot-Setup.exe"
    if not installer.exists():
        raise SystemExit(f"Installer not found at {installer}")
    log(f"Installer: {installer} ({installer.stat().st_size / 1e6:.0f} MB)")
    return installer


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--version", default=json.loads((APP / "package.json").read_text())["version"])
    ap.add_argument("--skip-npm", action="store_true", help="reuse installed node_modules")
    args = ap.parse_args()

    if os.name != "nt":
        raise SystemExit("The MeetJot installer is built on Windows")
    log(f"Building MeetJot {args.version}")
    ensure_python_runtime()
    verify_python_runtime()
    ensure_model()
    write_build_config()
    shutil.rmtree(APP / "dist", ignore_errors=True)
    build_electron(args.version, args.skip_npm)
    return 0


if __name__ == "__main__":
    sys.exit(main())
