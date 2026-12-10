"""
Alternative audio recording using soundcard library which has better loopback support.
This library can directly tap into the default speaker output without requiring Stereo Mix.
"""
from __future__ import annotations

import sys
import threading
import pathlib
import traceback
from typing import Dict, Any
import numpy as np

SOUND_AVAILABLE = False
SOUND_ERROR = None

try:
    import soundcard as sc
    import soundfile as sf
    SOUND_AVAILABLE = True
except Exception as e:
    SOUND_ERROR = str(e)


class AudioController:
    """Manages audio recording sessions for mic and system audio using soundcard."""
    
    def __init__(self):
        self._recording = False
        self._stop_event = threading.Event()
        self._threads = []
        self._mic_data = []
        self._sys_data = []
        self._samplerate = 48000  # Standard sample rate
        self._lock = threading.Lock()

    def start(self, *, channels: int = 1, blocksize: int = 1024) -> Dict[str, Any]:
        """Start recording mic and system audio."""
        with self._lock:
            if not SOUND_AVAILABLE:
                return {"status": "error", "error": "sound-unavailable", "detail": SOUND_ERROR}

            if self._recording:
                return {"status": "already_recording"}

            self._recording = True
            self._stop_event.clear()
            self._mic_data = []
            self._sys_data = []

            try:
                # Get default microphone
                mics = sc.all_microphones(include_loopback=False)
                if not mics:
                    raise RuntimeError("No microphone found")
                
                default_mic = sc.default_microphone()
                print(f"[AUDIO] Selected microphone: {default_mic.name}", file=sys.stderr)
                
                # Get default speaker (loopback)
                default_speaker = sc.default_speaker()
                print(f"[AUDIO] Tapping into speaker: {default_speaker.name}", file=sys.stderr)
                
                def rec_mic():
                    try:
                        with default_mic.recorder(samplerate=self._samplerate, channels=channels, blocksize=blocksize) as mic:
                            print(f"[AUDIO] Microphone recording started", file=sys.stderr)
                            while not self._stop_event.is_set():
                                data = mic.record(numframes=blocksize)
                                if data is not None and len(data) > 0:
                                    self._mic_data.append(data)
                    except Exception as e:
                        print(f"[AUDIO] Microphone recording failed: {e}", file=sys.stderr)
                        traceback.print_exc(file=sys.stderr)

                def rec_sys():
                    try:
                        # Use loopback mode to capture speaker output
                        with default_speaker.recorder(samplerate=self._samplerate, channels=channels, blocksize=blocksize) as speaker:
                            print(f"[AUDIO] System audio recording started (loopback mode)", file=sys.stderr)
                            while not self._stop_event.is_set():
                                data = speaker.record(numframes=blocksize)
                                if data is not None and len(data) > 0:
                                    self._sys_data.append(data)
                    except Exception as e:
                        print(f"[AUDIO] System audio recording failed: {e}", file=sys.stderr)
                        traceback.print_exc(file=sys.stderr)

                self._threads = []
                t1 = threading.Thread(target=rec_mic, daemon=True)
                self._threads.append(t1)
                t1.start()

                t2 = threading.Thread(target=rec_sys, daemon=True)
                self._threads.append(t2)
                t2.start()
                
                print(f"[AUDIO] Recording started with {len(self._threads)} threads", file=sys.stderr)
                return {"status": "started"}
                
            except Exception as exc:
                self._recording = False
                print(f"[AUDIO] Failed to start recording: {exc}", file=sys.stderr)
                traceback.print_exc(file=sys.stderr)
                return {"status": "error", "error": "start-failed", "detail": str(exc)}

    def stop(self, *, outdir: str, prefix: str) -> Dict[str, Any]:
        """Stop recording and save audio files."""
        with self._lock:
            try:
                if not self._recording:
                    return {"status": "not_recording"}

                print(f"[AUDIO] Stopping recording...", file=sys.stderr)
                self._stop_event.set()
                
                for t in self._threads:
                    t.join(timeout=2.0)

                self._recording = False

                print(f"[AUDIO] Collected {len(self._mic_data)} mic chunks, {len(self._sys_data)} system chunks", file=sys.stderr)

                outdir_path = pathlib.Path(outdir)
                outdir_path.mkdir(parents=True, exist_ok=True)

                mic_path = None
                if self._mic_data:
                    mic_path = str(outdir_path / f"{prefix}_mic.wav")
                    mic_audio = np.concatenate(self._mic_data, axis=0)
                    sf.write(mic_path, mic_audio, self._samplerate)
                    print(f"[AUDIO] Wrote microphone audio to: {mic_path}", file=sys.stderr)

                sys_path = None
                if self._sys_data:
                    sys_path = str(outdir_path / f"{prefix}_system.wav")
                    sys_audio = np.concatenate(self._sys_data, axis=0)
                    sf.write(sys_path, sys_audio, self._samplerate)
                    print(f"[AUDIO] Wrote system audio to: {sys_path}", file=sys.stderr)

                return {
                    "status": "stopped",
                    "mic": mic_path,
                    "system": sys_path
                }
            except Exception as e:
                tb_str = traceback.format_exc()
                print(f"[AUDIO] Error in stop method: {e}\n{tb_str}", file=sys.stderr)
                return {"status": "error", "error": "stop-failed", "detail": str(e)}

    def get_status(self) -> Dict[str, Any]:
        """Get current recording status."""
        with self._lock:
            return {"recording": self._recording}


# Global audio controller instance
audio_controller = AudioController()
