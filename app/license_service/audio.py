"""Audio recording controller (mic + system loopback) for the local service.

Design goals (fixes for data-loss bugs found in the audit):
- Audio is streamed to WAV files on disk while recording. Nothing is buffered in
  RAM, so long meetings don't need GBs of memory, and a crash/kill keeps the audio
  captured so far (wave rewrites the header on every write, so the file is valid).
- Each track records independently. If one device fails (USB headset unplugged,
  default device switched), we try to re-acquire it; if that fails the other
  track keeps recording and the failure is reported as a warning, never by
  discarding the whole meeting.
- start() resolves devices synchronously and fails fast with a clear error.
- stop() only returns after both files are fully closed.
- No mixed file: the pipeline transcribes mic (= the local user) and system
  (= remote participants) separately.
"""
from __future__ import annotations

import os
import sys
import threading
import time
import traceback
import wave
from dataclasses import dataclass, field
from typing import Any, Dict, Optional

import numpy as np

SOUND_AVAILABLE = False
SOUND_ERROR = None

try:
    import soundcard as sc
    SOUND_AVAILABLE = True
except Exception as e:  # pragma: no cover - depends on host audio stack
    SOUND_ERROR = str(e)

SAMPLE_RATE = 48000
DEVICE_INVALIDATED_MARKERS = ("0x88890004", "0x100000001", "AUDCLNT_E_DEVICE_INVALIDATED")
MAX_REACQUIRE_ATTEMPTS = 20


def _log(msg: str) -> None:
    print(f"[AUDIO] {msg}", file=sys.stderr, flush=True)


def _float_to_int16(x: np.ndarray) -> np.ndarray:
    x = np.asarray(x, dtype=np.float32)
    if x.ndim == 2:
        x = x.mean(axis=1)  # downmix to mono
    x = np.nan_to_num(x, nan=0.0, posinf=0.0, neginf=0.0)
    x = np.clip(x, -1.0, 1.0)
    return (x * 32767.0).astype(np.int16)


def _resolve_loopback_for_speaker(speaker) -> Any:
    loopbacks = sc.all_microphones(include_loopback=True)
    for lb in loopbacks:
        if lb.name == speaker.name and getattr(lb, "isloopback", True):
            return lb
    name_l = speaker.name.lower()
    for lb in loopbacks:
        if name_l in lb.name.lower() and getattr(lb, "isloopback", True):
            return lb
    for lb in loopbacks:
        if getattr(lb, "isloopback", False):
            _log(f"Using fallback loopback device: {lb.name}")
            return lb
    raise RuntimeError(f"No loopback (system audio) device found for speaker '{speaker.name}'")


def _resolve_mic():
    mic = sc.default_microphone()
    if mic is None:
        raise RuntimeError("No default microphone found")
    return mic


def _resolve_system():
    speaker = sc.default_speaker()
    if speaker is None:
        raise RuntimeError("No default speaker/output device found")
    return _resolve_loopback_for_speaker(speaker)


@dataclass
class _Track:
    name: str                       # "mic" | "system"
    path: str
    resolver: Any                   # callable returning a soundcard device
    device: Any = None
    writer: Optional[wave.Wave_write] = None
    frames_written: int = 0
    error: Optional[str] = None
    warnings: list = field(default_factory=list)
    thread: Optional[threading.Thread] = None


class AudioController:
    """Manages one recording session at a time."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._recording = False
        self._stop_event: Optional[threading.Event] = None
        self._tracks: Dict[str, _Track] = {}
        self._started_monotonic = 0.0
        self._started_wall = 0.0
        self._blocksize = 4096

    # ------------------------------------------------------------------ helpers
    def _open_writer(self, path: str) -> wave.Wave_write:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        wf = wave.open(path, "wb")
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(SAMPLE_RATE)
        return wf

    def _write(self, track: _Track, samples_i16: np.ndarray) -> None:
        if track.writer is None or samples_i16.size == 0:
            return
        track.writer.writeframes(samples_i16.tobytes())  # header patched on each write
        track.frames_written += int(samples_i16.shape[0])

    def _pad_to_wallclock(self, track: _Track) -> None:
        """Insert silence so the track stays time-aligned after a gap (device re-acquire)."""
        expected = int((time.monotonic() - self._started_monotonic) * SAMPLE_RATE)
        missing = expected - track.frames_written
        if missing > SAMPLE_RATE // 10:  # > 100 ms
            self._write(track, np.zeros(missing, dtype=np.int16))

    def _record_track(self, track: _Track) -> None:
        stop = self._stop_event
        attempts = 0
        first_chunk = True
        while not stop.is_set():
            try:
                if track.device is None:
                    track.device = track.resolver()
                with track.device.recorder(samplerate=SAMPLE_RATE, channels=1, blocksize=self._blocksize) as rec:
                    attempts = 0
                    while not stop.is_set():
                        chunk = rec.record(numframes=self._blocksize)
                        if first_chunk:
                            # align the start of this track with the session start
                            first_chunk = False
                            lead = int((time.monotonic() - self._started_monotonic) * SAMPLE_RATE) - len(chunk)
                            if lead > SAMPLE_RATE // 20:
                                self._write(track, np.zeros(lead, dtype=np.int16))
                        self._write(track, _float_to_int16(chunk))
                return
            except Exception as exc:  # device lost or unavailable
                msg = str(exc)
                attempts += 1
                invalidated = any(m in msg for m in DEVICE_INVALIDATED_MARKERS)
                _log(f"{track.name} capture error (attempt {attempts}): {msg}")
                if attempts > MAX_REACQUIRE_ATTEMPTS or stop.is_set():
                    track.error = msg
                    track.warnings.append(f"{track.name} audio stopped early: {msg}")
                    return
                if attempts == 1:
                    track.warnings.append(
                        f"{track.name} device {'changed or was disconnected' if invalidated else 'error'}; re-acquiring")
                track.device = None  # re-resolve the (possibly new) default device
                stop.wait(min(0.25 * attempts, 2.0))
                if not stop.is_set():
                    self._pad_to_wallclock(track)

    # --------------------------------------------------------------- public API
    def start(self, *, channels: int = 1, blocksize: int = 4096,
              outdir: Optional[str] = None, prefix: str = "audio") -> Dict[str, Any]:
        with self._lock:
            if not SOUND_AVAILABLE:
                return {"status": "error", "error": "sound-unavailable", "detail": SOUND_ERROR}
            if self._recording:
                return {"status": "already_recording"}

            if not outdir:
                outdir = os.path.join(os.getenv("APPDATA", os.path.expanduser("~")), "meet-jot", "recordings",
                                      time.strftime("%Y%m%d-%H%M%S"))
            os.makedirs(outdir, exist_ok=True)
            self._blocksize = int(blocksize) if blocksize else 4096

            warnings = []
            tracks: Dict[str, _Track] = {}
            for name, resolver in (("mic", _resolve_mic), ("system", _resolve_system)):
                track = _Track(name=name, path=os.path.join(outdir, f"{prefix}_{name}.wav"), resolver=resolver)
                try:
                    track.device = resolver()
                    _log(f"{name} device: {track.device.name}")
                except Exception as exc:
                    track.error = str(exc)
                    warnings.append(f"{name} audio unavailable: {exc}")
                    _log(f"{name} device unavailable: {exc}")
                    continue
                tracks[name] = track

            if not tracks:
                return {"status": "error", "error": "no-audio-devices", "detail": "; ".join(warnings)}

            try:
                for track in tracks.values():
                    track.writer = self._open_writer(track.path)
            except Exception as exc:
                for track in tracks.values():
                    if track.writer:
                        track.writer.close()
                return {"status": "error", "error": "cannot-write", "detail": str(exc)}

            self._tracks = tracks
            self._stop_event = threading.Event()
            self._started_monotonic = time.monotonic()
            self._started_wall = time.time()
            for track in tracks.values():
                track.warnings.extend(w for w in warnings if not w.startswith(track.name))
                track.thread = threading.Thread(target=self._record_track, args=(track,),
                                                name=f"rec-{track.name}", daemon=True)
                track.thread.start()
            self._recording = True
            self._start_warnings = warnings
            return {"status": "started", "outdir": outdir, "tracks": list(tracks), "warnings": warnings}

    def stop(self, *, outdir: Optional[str] = None, prefix: Optional[str] = None) -> Dict[str, Any]:
        """Stop and return the final file paths. outdir/prefix are ignored when the
        session was started with an outdir (files are already in place)."""
        with self._lock:
            if not self._recording:
                return {"status": "not_recording"}
            try:
                self._stop_event.set()
                for track in self._tracks.values():
                    if track.thread:
                        track.thread.join(timeout=30)
                        if track.thread.is_alive():
                            track.warnings.append(f"{track.name} recorder did not stop cleanly")
                result: Dict[str, Any] = {"status": "stopped", "mic": "", "system": "", "mix": ""}
                warnings = list(getattr(self, "_start_warnings", []))
                for track in self._tracks.values():
                    try:
                        if track.writer:
                            track.writer.close()
                    except Exception as exc:
                        warnings.append(f"{track.name}: failed to finalize file: {exc}")
                    for w in track.warnings:
                        if w not in warnings:
                            warnings.append(w)
                    if track.frames_written > SAMPLE_RATE // 2 and os.path.exists(track.path):
                        final_path = track.path
                        if outdir:
                            # move into the requested meeting folder (e.g. the job dir)
                            os.makedirs(outdir, exist_ok=True)
                            target = os.path.join(outdir, f"{prefix or 'audio'}_{track.name}.wav")
                            if os.path.abspath(target) != os.path.abspath(track.path):
                                try:
                                    os.replace(track.path, target)
                                    final_path = target
                                except OSError as exc:
                                    warnings.append(f"{track.name}: could not move file to {outdir}: {exc}")
                        result[track.name] = final_path
                    elif os.path.exists(track.path):
                        try:
                            os.remove(track.path)
                        except OSError:
                            pass
                # remove the now-empty temporary session folder
                session_dirs = {os.path.dirname(t.path) for t in self._tracks.values()}
                for d in session_dirs:
                    try:
                        if outdir and os.path.abspath(d) != os.path.abspath(outdir) and not os.listdir(d):
                            os.rmdir(d)
                    except OSError:
                        pass
                result["duration_sec"] = round(time.time() - self._started_wall, 2)
                result["warnings"] = warnings
                if not result["mic"] and not result["system"]:
                    result["status"] = "error"
                    result["error"] = "recording-failed"
                    result["detail"] = "; ".join(warnings) or "No audio was captured"
                return result
            except Exception as exc:
                _log(f"stop failed: {exc}\n{traceback.format_exc()}")
                return {"status": "error", "error": "stop-failed", "detail": str(exc)}
            finally:
                self._recording = False
                self._tracks = {}

    def get_status(self) -> Dict[str, Any]:
        with self._lock:
            if not self._recording:
                return {"recording": False}
            return {
                "recording": True,
                "elapsed_sec": round(time.time() - self._started_wall, 1),
                "tracks": {
                    name: {
                        "seconds": round(t.frames_written / SAMPLE_RATE, 1),
                        "error": t.error,
                        "alive": bool(t.thread and t.thread.is_alive()),
                    }
                    for name, t in self._tracks.items()
                },
            }


audio_controller = AudioController()
