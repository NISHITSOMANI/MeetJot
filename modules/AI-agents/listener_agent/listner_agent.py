#!/usr/bin/env python3
"""
MeetJot Listener Agent (Stage 1) - local speech-to-text.

Transcribes the two per-meeting tracks separately with faster-whisper
``small.en`` (CPU, int8, VAD on) and writes transcript.json (schema v2).

    listner_agent.py --meta <meta.json> --output <transcript.json>
                     [--model-dir <dir>] [--threads N]

Speakers: the microphone track is attributed to the user (meta.user_name,
fallback "Me"); the system/loopback track is attributed to "Remote".
There is no diarization model.

Process protocol (see the shared pipeline contract):
  * stdout: ``PROGRESS {json}`` lines, then a final ``RESULT {json}`` line.
  * stderr: logs.
  * exit 0 on success, non-zero on failure.

The model is loaded from a local directory only; this script never downloads
anything. Audio is decoded in memory (PyAV via faster_whisper.decode_audio), so
no temporary audio files are written. It does not depend on the cwd.
"""

from __future__ import annotations

import argparse
import difflib
import json
import logging
import os
import re
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPT_DIR.parent.parent.parent
DEFAULT_MODEL_DIR = REPO_ROOT / "models" / "faster-whisper-small.en"
MODEL_LABEL = "faster-whisper small.en int8"
SAMPLE_RATE = 16000

# Hallucination / quality guards (contract values)
NO_SPEECH_PROB_MAX = 0.6
AVG_LOGPROB_MIN = -1.0
COMPRESSION_RATIO_MAX = 2.4
ECHO_SIMILARITY = 0.6
SILENCE_RMS = 1e-4  # ~ -80 dBFS: treat the whole track as silent below this

# Phrases Whisper is known to invent on silence / noise.
_HALLUCINATION_PHRASES = {
    "thank you", "thanks for watching", "thank you for watching",
    "thank you so much for watching", "please subscribe", "subscribe",
    "like and subscribe", "bye", "you", "so", "okay", "the end",
    "thanks for listening", "thank you for listening",
}

log = logging.getLogger("listener")


# --------------------------------------------------------------------------- #
# Protocol helpers
# --------------------------------------------------------------------------- #
def _emit(prefix: str, payload: Dict[str, Any]) -> None:
    sys.stdout.write(f"{prefix} {json.dumps(payload, ensure_ascii=False)}\n")
    sys.stdout.flush()


def progress(pct: float, message: str, stage: str = "transcription") -> None:
    _emit("PROGRESS", {"stage": stage, "pct": int(max(0, min(100, round(pct)))), "message": message})


def result_ok(output: Path) -> None:
    _emit("RESULT", {"success": True, "output": str(output)})


def result_fail(error: str) -> None:
    _emit("RESULT", {"success": False, "error": error})


def _fmt_ts(seconds: float) -> str:
    seconds = max(0, int(seconds))
    h, rem = divmod(seconds, 3600)
    m, s = divmod(rem, 60)
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m:02d}:{s:02d}"


def _norm_text(text: str) -> str:
    return " ".join(re.sub(r"[^a-z0-9' ]+", " ", text.lower()).split())


# --------------------------------------------------------------------------- #
# Model / audio
# --------------------------------------------------------------------------- #
def resolve_model_dir(cli_value: Optional[str]) -> Path:
    raw = cli_value or os.environ.get("MEETJOT_WHISPER_MODEL_DIR") or str(DEFAULT_MODEL_DIR)
    return Path(raw).expanduser().resolve()


def load_model(model_dir: Path, threads: int):
    if not model_dir.is_dir():
        raise FileNotFoundError(
            f"Whisper model directory not found: {model_dir}. "
            "Place the CTranslate2 'faster-whisper-small.en' model there "
            "(or set MEETJOT_WHISPER_MODEL_DIR)."
        )
    missing = [f for f in ("model.bin", "config.json", "tokenizer.json") if not (model_dir / f).is_file()]
    if missing:
        raise FileNotFoundError(
            f"Whisper model directory {model_dir} is incomplete (missing: {', '.join(missing)})."
        )
    # Belt and braces: never let huggingface_hub go online from this process.
    os.environ.setdefault("HF_HUB_OFFLINE", "1")
    from faster_whisper import WhisperModel  # imported lazily (slow import)

    return WhisperModel(
        str(model_dir),
        device="cpu",
        compute_type="int8",
        cpu_threads=threads,
        num_workers=1,
        local_files_only=True,
    )


def decode_track(path: str):
    from faster_whisper import decode_audio

    return decode_audio(path, sampling_rate=SAMPLE_RATE)


# --------------------------------------------------------------------------- #
# Segment filtering
# --------------------------------------------------------------------------- #
def _has_repetition_loop(text: str) -> bool:
    """Detect 'the the the the' / repeated-phrase hallucination loops."""
    words = _norm_text(text).split()
    if len(words) < 8:
        return False
    for n in (1, 2, 3, 4):
        grams = [" ".join(words[i:i + n]) for i in range(0, len(words) - n + 1)]
        if not grams:
            continue
        most = max(grams.count(g) for g in set(grams))
        if most * n >= 0.6 * len(words) and most >= 4:
            return True
    return False


def keep_segment(seg) -> Tuple[bool, str]:
    text = (seg.text or "").strip()
    norm = _norm_text(text)
    if not norm:
        return False, "empty"
    if seg.no_speech_prob > NO_SPEECH_PROB_MAX and seg.avg_logprob < AVG_LOGPROB_MIN:
        return False, "no_speech"
    if seg.compression_ratio > COMPRESSION_RATIO_MAX:
        return False, "compression_ratio"
    if _has_repetition_loop(text):
        return False, "repetition_loop"
    if norm in _HALLUCINATION_PHRASES and (seg.no_speech_prob > 0.3 or seg.avg_logprob < -0.8):
        return False, "hallucination_phrase"
    return True, ""


VAD_PARAMS = {"min_silence_duration_ms": 500, "speech_pad_ms": 300}
TURN_GAP_S = 1.0  # silence that separates two speaking turns on one track


def speech_groups(audio) -> List[Tuple[float, float]]:
    """Speaking turns on a track: VAD speech regions merged across gaps < TURN_GAP_S."""
    from faster_whisper.vad import VadOptions, get_speech_timestamps

    groups: List[List[float]] = []
    for c in get_speech_timestamps(audio, VadOptions(**VAD_PARAMS)):
        s, e = c["start"] / SAMPLE_RATE, c["end"] / SAMPLE_RATE
        if groups and s - groups[-1][1] < TURN_GAP_S:
            groups[-1][1] = e
        else:
            groups.append([s, e])
    return [(s, e) for s, e in groups]


def split_by_turns(seg: Dict[str, Any], groups: List[Tuple[float, float]]) -> List[Dict[str, Any]]:
    """With VAD, Whisper concatenates speech chunks and may emit one segment that
    spans several turns separated by long silences (when the other side was
    talking). Split such a segment at sentence boundaries, assigning sentences to
    turns in proportion to each turn's speech duration. Cheap alternative to word
    timestamps; keeps the merged transcript in the right order."""
    spans = [(max(seg["start"], s), min(seg["end"], e)) for s, e in groups
             if s < seg["end"] and e > seg["start"]]
    spans = [(s, e) for s, e in spans if e - s > 0.2]
    if len(spans) < 2:
        return [seg]
    sentences = [x for x in re.split(r"(?<=[.!?])\s+", seg["text"].strip()) if x.strip()]
    if len(sentences) < 2:
        return [seg]
    total_dur = sum(e - s for s, e in spans)
    bounds, acc = [], 0.0
    for s, e in spans:
        acc += (e - s) / total_dur
        bounds.append(acc)
    total_chars = sum(len(x) for x in sentences)
    buckets: List[List[str]] = [[] for _ in spans]
    pos = 0
    for x in sentences:
        mid = (pos + len(x) / 2) / total_chars
        pos += len(x)
        idx = next((i for i, b in enumerate(bounds) if mid <= b + 1e-9), len(spans) - 1)
        buckets[idx].append(x)
    out = []
    for (s, e), texts in zip(spans, buckets):
        if texts:
            out.append({**seg, "start": round(s, 2), "end": round(e, 2), "text": " ".join(texts)})
    return out or [seg]


def transcribe_track(model, audio, channel: str, speaker: str, on_progress) -> List[Dict[str, Any]]:
    duration = len(audio) / SAMPLE_RATE
    try:
        groups = speech_groups(audio)
    except Exception:  # never fatal: only used to refine segment boundaries
        log.exception("[%s] VAD grouping failed", channel)
        groups = []
    segments_iter, info = model.transcribe(
        audio,
        language="en",
        task="transcribe",
        beam_size=int(os.environ.get("MEETJOT_WHISPER_BEAM", "1")),
        vad_filter=True,
        vad_parameters=VAD_PARAMS,
        condition_on_previous_text=False,
        word_timestamps=False,
        temperature=[0.0, 0.2, 0.4, 0.6],
    )
    out: List[Dict[str, Any]] = []
    dropped = 0
    for seg in segments_iter:
        ok, reason = keep_segment(seg)
        if ok:
            out.extend(split_by_turns({
                "start": round(float(seg.start), 2),
                "end": round(float(seg.end), 2),
                "speaker": speaker,
                "channel": channel,
                "text": seg.text.strip(),
                "avg_logprob": round(float(seg.avg_logprob), 3),
                "no_speech_prob": round(float(seg.no_speech_prob), 3),
            }, groups))
        else:
            dropped += 1
            log.info("[%s] dropped segment (%s): %r", channel, reason, seg.text)
        if duration > 0:
            on_progress(min(1.0, float(seg.end) / duration))
    on_progress(1.0)
    log.info("[%s] %d segments kept, %d dropped", channel, len(out), dropped)
    return out


# --------------------------------------------------------------------------- #
# Echo / bleed dedup and merge
# --------------------------------------------------------------------------- #
def _overlaps(a: Dict[str, Any], b: Dict[str, Any], tolerance: float = 0.5) -> bool:
    return a["start"] < b["end"] + tolerance and b["start"] < a["end"] + tolerance


def _similar(a: str, b: str) -> float:
    na, nb = _norm_text(a), _norm_text(b)
    if not na or not nb:
        return 0.0
    return difflib.SequenceMatcher(None, na, nb).ratio()


def _partial_similar(needle: str, haystack: str) -> float:
    """Best ratio of `needle` against any equally long window of `haystack`."""
    a, b = _norm_text(needle), _norm_text(haystack)
    if not a or not b:
        return 0.0
    if len(a) > len(b):
        return difflib.SequenceMatcher(None, a, b).ratio()
    if a in b:
        return 1.0
    best = 0.0
    sm = difflib.SequenceMatcher(None, a, b, autojunk=False)
    for blk in sm.get_matching_blocks():
        if blk.size:
            start = max(0, blk.b - blk.a)
            best = max(best, difflib.SequenceMatcher(None, a, b[start:start + len(a)]).ratio())
    return best


_SENTENCE_SPLIT = re.compile(r"(?<=[.!?])\s+")


def drop_echo(mic: List[Dict[str, Any]], system: List[Dict[str, Any]]) -> Tuple[List[Dict[str, Any]], int]:
    """Remove loudspeaker bleed of the remote audio from the mic track.

    A mic segment is dropped if it overlaps a system segment in time and the
    texts are similar (difflib ratio >= 0.6). Because the two tracks segment
    differently, mic sentences that are (near-)verbatim contained in the
    overlapping remote text are removed too; a segment with nothing left is
    dropped."""
    if not mic or not system:
        return mic, 0
    kept, dropped = [], 0
    for m in mic:
        near = [s for s in system if _overlaps(m, s, tolerance=1.0)]
        if not near:
            kept.append(m)
            continue
        if any(_similar(m["text"], s["text"]) >= ECHO_SIMILARITY for s in near):
            dropped += 1
            log.info("[mic] dropped echo of remote audio: %r", m["text"])
            continue
        remote_text = " ".join(s["text"] for s in near)
        sentences = [x for x in _SENTENCE_SPLIT.split(m["text"].strip()) if x.strip()]
        own = [x for x in sentences
               if not (len(_norm_text(x).split()) >= 2 and _partial_similar(x, remote_text) >= 0.8)]
        if not own:
            dropped += 1
            log.info("[mic] dropped echo of remote audio: %r", m["text"])
        elif len(own) < len(sentences):
            log.info("[mic] removed echoed sentences from %r", m["text"])
            kept.append({**m, "text": " ".join(own)})
        else:
            kept.append(m)
    return kept, dropped


def merge_segments(*tracks: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    merged = sorted((s for t in tracks for s in t), key=lambda s: (s["start"], s["end"]))
    out = []
    for i, s in enumerate(merged, 1):
        out.append({"id": f"u{i:04d}", **s})
    return out


def build_full_transcript(segments: List[Dict[str, Any]]) -> str:
    return "\n".join(f"[{_fmt_ts(s['start'])}] {s['speaker']}: {s['text']}" for s in segments)


# --------------------------------------------------------------------------- #
# Main
# --------------------------------------------------------------------------- #
def run(meta_path: Path, output_path: Path, model_dir: Path, threads: int) -> Dict[str, Any]:
    t0 = time.time()
    meta = json.loads(meta_path.read_text(encoding="utf-8-sig"))
    user_name = (meta.get("user_name") or "").strip() or "Me"
    if user_name.lower() == "remote":
        user_name = "Me"
    warnings: List[str] = []

    tracks = [
        ("mic", user_name, (meta.get("mic_path") or "").strip()),
        ("system", "Remote", (meta.get("system_path") or "").strip()),
    ]

    # Decode first (cheap) so progress can be weighted by audio length.
    progress(1, "Loading audio")
    decoded: List[Tuple[str, str, Any]] = []
    durations: Dict[str, float] = {}
    provided = broken = 0
    for channel, speaker, path in tracks:
        if path:
            provided += 1
        if not path:
            warnings.append(f"{channel} track: no audio file recorded")
            continue
        p = Path(path)
        if not p.is_absolute():
            p = (meta_path.parent / p).resolve()
        if not p.is_file():
            warnings.append(f"{channel} track: file not found ({p})")
            broken += 1
            continue
        try:
            audio = decode_track(str(p))
        except Exception as exc:  # corrupt/unsupported file: keep going with the other track
            log.exception("Failed to decode %s", p)
            warnings.append(f"{channel} track: could not be decoded ({exc})")
            broken += 1
            continue
        durations[channel] = len(audio) / SAMPLE_RATE
        probe = audio[::8].astype("float64")  # subsample: cheap RMS on long recordings
        if len(audio) == 0 or float((probe ** 2).mean() ** 0.5) < SILENCE_RMS:
            warnings.append(f"{channel} track: silent")
            continue
        decoded.append((channel, speaker, audio))

    if provided and broken == provided:
        # Every recorded file is missing/corrupt: that is a failure, not an empty meeting.
        raise RuntimeError("No usable audio: " + "; ".join(warnings))

    duration_sec = round(max(durations.values()) if durations else float(meta.get("duration_sec") or 0.0), 2)
    results: Dict[str, List[Dict[str, Any]]] = {"mic": [], "system": []}
    failures = 0

    if decoded:
        progress(4, "Loading speech model")
        model = load_model(model_dir, threads)  # missing model => hard failure
        progress(10, "Speech model loaded")

        total_audio = sum(len(a) for _, _, a in decoded) or 1
        done_audio = 0
        for channel, speaker, audio in decoded:
            share = len(audio) / total_audio
            base = 10 + 85 * done_audio / total_audio
            label = "your microphone" if channel == "mic" else "remote audio"
            progress(base, f"Transcribing {label}")
            last = [-1]

            def on_progress(frac: float, base=base, share=share, label=label) -> None:
                pct = int(base + 85 * share * frac)
                if pct != last[0]:
                    last[0] = pct
                    progress(pct, f"Transcribing {label}")

            try:
                results[channel] = transcribe_track(model, audio, channel, speaker, on_progress)
            except Exception as exc:
                failures += 1
                log.exception("Transcription failed for %s track", channel)
                warnings.append(f"{channel} track: transcription failed ({exc})")
            done_audio += len(audio)

        if failures == len(decoded):
            raise RuntimeError("Transcription failed for every audio track: " + "; ".join(warnings))
    else:
        log.warning("No usable audio; writing an empty transcript")

    progress(96, "Merging tracks")
    mic_segments, echo_dropped = drop_echo(results["mic"], results["system"])
    if echo_dropped:
        log.info("Dropped %d mic segments as echo of the remote track", echo_dropped)
    segments = merge_segments(mic_segments, results["system"])

    speakers: List[str] = []
    for ch, spk in (("mic", user_name), ("system", "Remote")):
        if any(s["channel"] == ch for s in segments):
            speakers.append(spk)

    seconds = round(time.time() - t0, 2)
    transcript = {
        "schema_version": 2,
        "meeting": {
            "job_id": meta.get("job_id", ""),
            "session_name": meta.get("session_name", ""),
            "started_at": meta.get("started_at", ""),
            "timezone": meta.get("timezone", ""),
            "user_name": user_name,
        },
        "model": MODEL_LABEL,
        "speakers": speakers,
        "segments": segments,
        "full_transcript": build_full_transcript(segments),
        "duration_sec": duration_sec,
        "warnings": warnings,
        "processing": {
            "seconds": seconds,
            "rtf": round(seconds / duration_sec, 3) if duration_sec > 0 else None,
            "echo_segments_dropped": echo_dropped,
        },
    }

    output_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = output_path.with_name(output_path.name + ".tmp")
    try:
        tmp.write_text(json.dumps(transcript, indent=2, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, output_path)
    finally:
        if tmp.exists():
            tmp.unlink()
    progress(100, f"Transcription complete ({len(segments)} segments)")
    return transcript


def _default_threads() -> int:
    n = os.cpu_count() or 4
    return max(1, min(8, n - 2 if n > 4 else n))


def main(argv: Optional[List[str]] = None) -> int:
    logging.basicConfig(level=logging.INFO, stream=sys.stderr,
                        format="%(asctime)s [listener] %(levelname)s %(message)s")
    ap = argparse.ArgumentParser(description="MeetJot listener agent (faster-whisper)")
    ap.add_argument("--meta", required=True, help="Path to meta.json")
    ap.add_argument("--output", required=True, help="Path for transcript.json")
    ap.add_argument("--model-dir", default=None, help="faster-whisper model directory")
    ap.add_argument("--threads", type=int, default=_default_threads(), help="CPU threads for inference")
    args = ap.parse_args(argv)

    try:
        meta_path = Path(args.meta).expanduser().resolve()
        output_path = Path(args.output).expanduser().resolve()
        model_dir = resolve_model_dir(args.model_dir)
        log.info("meta=%s output=%s model=%s threads=%d", meta_path, output_path, model_dir, args.threads)
        t = run(meta_path, output_path, model_dir, max(1, args.threads))
        log.info("Done: %d segments, %.1fs audio, %.1fs processing (RTF %s)",
                 len(t["segments"]), t["duration_sec"], t["processing"]["seconds"], t["processing"]["rtf"])
        result_ok(output_path)
        return 0
    except Exception as exc:
        log.exception("Listener failed")
        result_fail(str(exc))
        return 1


if __name__ == "__main__":
    sys.exit(main())
