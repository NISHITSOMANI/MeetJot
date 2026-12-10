#!/usr/bin/env python3
"""
Audio Recording Service for MeetJot - HTTP API Server
Provides endpoints to start/stop audio recording of mic and system audio.
Runs on port 12101 by default.
"""
from __future__ import annotations

import sys
import threading
import pathlib
import traceback
import queue
import tempfile
import shutil
import os
from flask import Flask, request, jsonify
from flask_cors import CORS

# Add backend to path to import meetjot
# app/audio_service/app.py -> ../../modules/audio_module/backend
BACKEND_DIR = pathlib.Path(__file__).resolve().parents[2] / 'modules' / 'audio_module' / 'backend'
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

SOUND_AVAILABLE = False
SOUND_ERROR = None

try:
    import soundcard as sc
    from meetjot.audio.capture import RecordingConfig, record_dual_wav
    SOUND_AVAILABLE = True
except Exception as e:
    SOUND_ERROR = str(e)
    # Warning: if dependencies are missing, the service starts but recording will fail.

app = Flask(__name__)
CORS(app)

class AudioController:
    def __init__(self):
        self._recording = False
        self._stop_event = None
        self._thread = None
        self._lock = threading.Lock()
        self._temp_dir = None
        self._temp_files = {}
        self._record_error = None

    def start(self, *, channels=1, blocksize=4096, **_kwargs):
        with self._lock:
            if not SOUND_AVAILABLE:
                return {"status": "error", "error": "sound-unavailable", "detail": SOUND_ERROR}

            if self._recording:
                return {"status": "already_recording"}

            self._recording = True
            self._stop_event = threading.Event()
            self._record_error = None

            # Create a temporary directory for the ongoing recording
            self._temp_dir = tempfile.mkdtemp()
            self._temp_files = {
                "mic": os.path.join(self._temp_dir, "mic.wav"),
                "system": os.path.join(self._temp_dir, "system.wav"),
                "mix": os.path.join(self._temp_dir, "mix.wav")
            }

            # Configure recording for a very long duration (effectively until stopped)
            cfg = RecordingConfig(
                samplerate=48000,
                channels=channels,
                seconds=86400 * 7,  # 7 days limit
                blocksize=blocksize,
            )

            def _run():
                try:
                    print(f"[DEBUG] Starting recording thread using soundcard backend", file=sys.stderr)
                    record_dual_wav(
                        cfg=cfg,
                        mic_wav_path=self._temp_files["mic"],
                        system_wav_path=self._temp_files["system"],
                        mix_wav_path=self._temp_files["mix"],
                        stop_event=self._stop_event
                    )
                    print(f"[DEBUG] Recording thread finished successfully", file=sys.stderr)
                except Exception as e:
                    print(f"[ERROR] Recording thread failed: {e}", file=sys.stderr)
                    traceback.print_exc(file=sys.stderr)
                    self._record_error = str(e)

            self._thread = threading.Thread(target=_run, daemon=True)
            self._thread.start()

            return {"status": "started"}

    def stop(self, *, outdir: str, prefix: str):
        with self._lock:
            try:
                if not self._recording:
                    return {"status": "not_recording"}

                print(f"[DEBUG] Stopping recording...", file=sys.stderr)
                # Signal stop
                if self._stop_event:
                    self._stop_event.set()
                
                # Wait for thread
                if self._thread:
                    self._thread.join(timeout=5.0)
                    if self._thread.is_alive():
                        print("[ERROR] Recording thread timed out on join", file=sys.stderr)

                self._recording = False
                
                # Check for errors during recording
                if self._record_error:
                    if self._temp_dir and os.path.exists(self._temp_dir):
                        shutil.rmtree(self._temp_dir, ignore_errors=True)
                    return {"status": "error", "error": "recording-failed", "detail": self._record_error}

                # Ensure output directory exists
                out_path = pathlib.Path(outdir)
                out_path.mkdir(parents=True, exist_ok=True)

                mic_path_final = None
                sys_path_final = None
                
                # Move files from temp to destination
                if self._temp_dir:
                    src_mic = self._temp_files.get("mic")
                    if src_mic and os.path.exists(src_mic):
                        dst_mic = out_path / f"{prefix}_mic.wav"
                        shutil.move(src_mic, dst_mic)
                        mic_path_final = str(dst_mic)
                        print(f"[DEBUG] Saved mic audio: {mic_path_final}", file=sys.stderr)

                    src_sys = self._temp_files.get("system")
                    if src_sys and os.path.exists(src_sys):
                        dst_sys = out_path / f"{prefix}_system.wav"
                        shutil.move(src_sys, dst_sys)
                        sys_path_final = str(dst_sys)
                        print(f"[DEBUG] Saved system audio: {sys_path_final}", file=sys.stderr)
                    
                    # Optionally move mix if needed? The API currently only returns mic/sys paths.
                    # We will just clean up the mix file.

                    # Cleanup temp dir
                    shutil.rmtree(self._temp_dir, ignore_errors=True)
                    self._temp_dir = None

                return {
                    "status": "stopped",
                    "mic": mic_path_final or "",
                    "system": sys_path_final or ""
                }

            except Exception as e:
                tb_str = traceback.format_exc()
                print(f"Error in stop method: {e}\n{tb_str}", file=sys.stderr)
                return {"status": "error", "error": "stop-failed", "detail": str(e)}

    def get_status(self):
        with self._lock:
            return {"recording": self._recording}


# Global controller instance
controller = AudioController()


@app.route('/health', methods=['GET'])
def health():
    """Health check endpoint"""
    return jsonify({"status": "ok", "sound_available": SOUND_AVAILABLE})


@app.route('/start', methods=['POST'])
def start_recording():
    """Start recording endpoint"""
    try:
        data = request.get_json() or {}
        channels = data.get('channels', 1)
        blocksize = data.get('blocksize', 4096)
        
        result = controller.start(channels=channels, blocksize=blocksize)
        return jsonify(result)
    except Exception as e:
        print(f"[ERROR] /start endpoint failed: {e}", file=sys.stderr)
        traceback.print_exc(file=sys.stderr)
        return jsonify({"status": "error", "detail": str(e)}), 500


@app.route('/stop', methods=['POST'])
def stop_recording():
    """Stop recording endpoint"""
    try:
        data = request.get_json() or {}
        outdir = data.get('outdir', str(pathlib.Path.cwd() / "out_audio"))
        prefix = data.get('prefix', 'rec')
        
        result = controller.stop(outdir=outdir, prefix=prefix)
        return jsonify(result)
    except Exception as e:
        print(f"[ERROR] /stop endpoint failed: {e}", file=sys.stderr)
        traceback.print_exc(file=sys.stderr)
        return jsonify({"status": "error", "detail": str(e)}), 500


@app.route('/status', methods=['GET'])
def get_status():
    """Get recording status endpoint"""
    try:
        result = controller.get_status()
        return jsonify(result)
    except Exception as e:
        print(f"[ERROR] /status endpoint failed: {e}", file=sys.stderr)
        return jsonify({"status": "error", "detail": str(e)}), 500


def main():
    """Main entry point for the audio service."""
    print("[INFO] Starting Audio Recording Service on port 12101", file=sys.stderr)
    print(f"[INFO] Sound available: {SOUND_AVAILABLE}", file=sys.stderr)
    if not SOUND_AVAILABLE:
        print(f"[ERROR] Sound libraries not available: {SOUND_ERROR}", file=sys.stderr)
    
    # Run Flask server
    app.run(host='127.0.0.1', port=12101, debug=False, threaded=True)


if __name__ == "__main__":
    main()
