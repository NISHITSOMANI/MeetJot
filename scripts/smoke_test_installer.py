"""Smoke-test a built MeetJot app folder with its OWN bundled Python and model.

    python scripts/smoke_test_installer.py app/dist/win-unpacked/resources

Checks, using only what ships in the installer:
  1. speech-to-text: scripts/fixtures/smoke_speech.wav (recorded with Windows text-to-speech;
     GitHub's runners have no voices) -> listener agent
  2. decision agent (rule-based mode, no Ollama needed) -> extracted items
  3. payload converter -> Jira/Calendar payloads
  4. local license service starts and answers /health and /license/status
Exits non-zero on any failure. Used by .github/workflows/release.yml.
"""
from __future__ import annotations

import json
import os
import secrets
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

FIXTURE = Path(__file__).resolve().parent / "fixtures" / "smoke_speech.wav"
SENTENCE = ("Priya, please fix the login bug by Friday. "
            "We decided to move the release to next month. "
            "Let's have a follow-up meeting next Tuesday at 3 PM.")


def fail(msg: str) -> None:
    print(f"[smoke] FAIL: {msg}", flush=True)
    sys.exit(1)


def ok(msg: str) -> None:
    print(f"[smoke] ok: {msg}", flush=True)


def tts_wav(path: Path) -> bool:
    ps = (
        "Add-Type -AssemblyName System.Speech; "
        "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer; "
        "$f = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, "
        "[System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono); "
        f"$s.SetOutputToWaveFile('{path}', $f); $s.Rate = -1; $s.Speak('{SENTENCE}'); $s.Dispose()"
    )
    res = subprocess.run(["powershell", "-NoProfile", "-Command", ps], capture_output=True, text=True)
    return res.returncode == 0 and path.exists() and path.stat().st_size > 10000


def main() -> int:
    if len(sys.argv) != 2:
        fail("usage: smoke_test_installer.py <resources dir>")
    res = Path(sys.argv[1]).resolve()
    py = res / "python" / "python.exe"
    for p in (py, res / "app" / "main.js", res / "modules", res / "models" / "faster-whisper-small.en" / "model.bin",
              res / "backend" / "static" / "index.html"):
        if not p.exists():
            fail(f"missing from the build: {p}")
    ok("bundled files present")

    work = Path(tempfile.mkdtemp(prefix="meetjot-smoke-"))
    env = {k: v for k, v in os.environ.items() if k not in ("PYTHONPATH", "PYTHONHOME", "MEETJOT_LICENSE_PUBLIC_KEY_PATH")}
    env.update({
        "PYTHONNOUSERSITE": "1", "PYTHONUTF8": "1", "PYTHONIOENCODING": "utf-8", "MEETJOT_PACKAGED": "1",
        "MEETJOT_USERDATA_DIR": str(work / "userdata"), "MEETJOT_LICENSE_DATA_DIR": str(work / "license_data"),
        "MEETJOT_DB_PATH": str(work / "meetjot.db"),
        "MEETJOT_OLLAMA_URL": "http://127.0.0.1:9",  # force the rule-based path: no Ollama in CI
    })
    (work / "userdata").mkdir()

    def run_py(args, timeout, cwd=None):
        r = subprocess.run([str(py), *args], capture_output=True, text=True, env=env, timeout=timeout, cwd=cwd)
        if r.returncode != 0:
            print(r.stdout[-3000:], r.stderr[-3000:], sep="\n")
            fail(f"{args[0]} exited with {r.returncode}")
        return r

    # 1. speech-to-text
    wav = FIXTURE if FIXTURE.exists() else work / "mic.wav"
    if wav != FIXTURE and not tts_wav(wav):
        fail("no speech fixture and Windows text-to-speech is unavailable")
    meta = {"job_id": "smoke", "session_name": "Smoke test", "started_at": "2026-12-19T10:00:00+05:30",
            "timezone": "Asia/Kolkata", "user_name": "Tester", "mic_path": str(wav), "system_path": ""}
    (work / "meta.json").write_text(json.dumps(meta))
    t0 = time.time()
    run_py([str(res / "modules" / "AI-agents" / "listener_agent" / "listner_agent.py"),
            "--meta", str(work / "meta.json"), "--output", str(work / "transcript.json")], timeout=900)
    transcript = json.loads((work / "transcript.json").read_text(encoding="utf-8"))
    text = " ".join(s.get("text", "") for s in transcript.get("segments", [])).lower()
    if "login" not in text and "friday" not in text:
        fail(f"transcript does not contain the spoken words: {text[:300]!r}")
    ok(f"speech-to-text in {time.time() - t0:.0f}s: {text[:120]!r}")

    # 2. decision agent (rule-based)
    run_py([str(res / "modules" / "AI-agents" / "decision_agent" / "run_decision_agent.py"),
            "--input", str(work / "transcript.json"), "--output", str(work / "decision.json"), "--no-llm"], timeout=300)
    decision = json.loads((work / "decision.json").read_text(encoding="utf-8"))
    items = decision.get("extracted_items", [])
    if not items:
        fail("decision agent extracted no items")
    ok(f"decision agent: {len(items)} items ({', '.join(sorted({i.get('type', '?') for i in items}))})")

    # 3. payload converter
    run_py([str(res / "app" / "payload_converter" / "converter.py"), "convert_decision_output_file",
            str(work / "decision.json"), "--output", str(work / "payloads.json")], timeout=120)
    if not (work / "payloads.json").exists():
        fail("converter wrote no payloads.json")
    ok("payload converter")

    # 4. local license service
    token = secrets.token_hex(16)
    port = 12199
    svc_env = dict(env, MEETJOT_SERVICE_TOKEN=token, LOCAL_LICENSE_PORT=str(port))
    proc = subprocess.Popen([str(py), "-m", "license_service"], cwd=str(res / "app"), env=svc_env,
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    try:
        deadline = time.time() + 90
        status = None
        while time.time() < deadline:
            if proc.poll() is not None:
                print(proc.stdout.read()[-3000:])
                fail("license service exited")
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=3) as r:
                    if r.status == 200:
                        with urllib.request.urlopen(f"http://127.0.0.1:{port}/license/status", timeout=10) as s:
                            status = json.loads(s.read())
                        break
            except OSError:
                time.sleep(1)
        if status is None:
            fail("license service did not answer /health")
        ok(f"license service: activated={status.get('activated')} reason={status.get('status_reason')}")
    finally:
        proc.kill()
    print("[smoke] all checks passed", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
