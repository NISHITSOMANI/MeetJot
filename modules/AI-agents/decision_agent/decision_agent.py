"""
MeetJot Decision Agent (Stage 2).

Turns transcript.json (schema v2) into decision_output.json (schema v2):
typed, grounded, dated and routed items plus a meeting summary.

Primary path: local LLM via Ollama (JSON-schema constrained output).
Fallback: rule-based extractors (only when Ollama is unreachable or the model
is missing / a call fails), marked extraction_method="rule_based_fallback".

No spaCy / torch / transformers dependency; importable on its own.
"""

from __future__ import annotations

import json
import logging
import sys
import time
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

_HERE = Path(__file__).resolve().parent
if str(_HERE) not in sys.path:
    sys.path.insert(0, str(_HERE))

from config import Config  # noqa: E402
from dates import get_tz, parse_meeting_start  # noqa: E402
from extractors import extract_candidates  # noqa: E402
from postprocess import fallback_summary, process_candidates, reconcile_summary  # noqa: E402
from schema import ROUTES, SCHEMA_VERSION  # noqa: E402

log = logging.getLogger("decision")

ProgressFn = Callable[[float, str], None]


def load_transcript(path: str | Path) -> Dict[str, Any]:
    """Load transcript.json; accepts schema v2 and the legacy v1 layout."""
    data = json.loads(Path(path).read_text(encoding="utf-8-sig"))
    segments = []
    for k, s in enumerate(data.get("segments") or [], 1):
        text = (s.get("text") or "").strip()
        if not text:
            continue
        segments.append({
            "id": s.get("id") or f"u{k:04d}",
            "start": float(s.get("start") or 0.0),
            "end": float(s.get("end") or s.get("start") or 0.0),
            "speaker": s.get("speaker") or "Unknown",
            "channel": s.get("channel", ""),
            "text": text,
            "avg_logprob": s.get("avg_logprob"),
            "no_speech_prob": s.get("no_speech_prob"),
        })
    if not segments and isinstance(data.get("full_transcript") or data.get("transcript"), str):
        # legacy plain-text transcript: one segment per line
        for k, line in enumerate((data.get("full_transcript") or data.get("transcript")).splitlines(), 1):
            line = line.strip()
            if line:
                speaker, _, text = line.partition(": ") if ": " in line else ("Unknown", "", line)
                segments.append({"id": f"u{k:04d}", "start": 0.0, "end": 0.0, "speaker": speaker,
                                 "channel": "", "text": text, "avg_logprob": None, "no_speech_prob": None})
    meeting = dict(data.get("meeting") or {})
    return {"meeting": meeting, "segments": segments, "duration_sec": data.get("duration_sec")}


class DecisionAgent:
    def __init__(self, model: str = Config.OLLAMA_MODEL, ollama_url: str = Config.OLLAMA_URL,
                 use_llm: bool = True, timeout: float = Config.LLM_TIMEOUT_S, client=None):
        self.model = model
        self.ollama_url = ollama_url
        self.use_llm = use_llm
        self.timeout = timeout
        self._client = client  # injectable for tests

    def _make_client(self):
        if self._client is None:
            from llm_extractor import OllamaClient
            self._client = OllamaClient(self.ollama_url, self.model, timeout=self.timeout)
        return self._client

    def process(self, transcript: Dict[str, Any], on_progress: Optional[ProgressFn] = None) -> Dict[str, Any]:
        t0 = time.time()
        progress = on_progress or (lambda p, m: None)
        meeting = transcript.get("meeting") or {}
        segments: List[Dict[str, Any]] = transcript.get("segments") or []
        tz_name = meeting.get("timezone") or getattr(get_tz(None), "key", None) or "UTC"
        start = parse_meeting_start(meeting.get("started_at"), tz_name)
        warnings: List[str] = []
        if not meeting.get("started_at"):
            warnings.append("Meeting start time missing; relative dates anchored to processing time")

        method, model_label, llm_calls = "rule_based_fallback", None, 0
        raw: Optional[List[Dict[str, Any]]] = None
        client = None
        if segments and self.use_llm:
            from llm_extractor import LLMUnavailable, extract_items
            try:
                client = self._make_client()
                progress(5, "Checking local AI model")
                client.check_available()
                progress(7, "Loading local AI model")
                if hasattr(client, "preload"):
                    client.preload()
                raw = extract_items(client, segments, meeting,
                                    on_progress=lambda f, m: progress(10 + 70 * f, m))
                method, model_label = "llm", self.model
            except (LLMUnavailable, ValueError) as exc:
                log.warning("LLM extraction unavailable, using rule-based fallback: %s", exc)
                warnings.append(f"LLM unavailable, used rule-based fallback: {exc}")
                raw = None
        elif segments and not self.use_llm:
            warnings.append("LLM disabled (--no-llm); used rule-based extractor")

        if raw is None:
            progress(40, "Extracting action items (rules)")
            raw = extract_candidates(segments)

        progress(82, "Validating items")
        items = process_candidates(raw, segments, start, tz_name, warnings)

        summary: Optional[Dict[str, Any]] = None
        if method == "llm" and client is not None:
            progress(85, "Writing meeting summary")
            try:
                from llm_extractor import summarize
                s = summarize(client, segments, meeting, items)
                summary = {
                    "overview": str(s.get("overview") or "").strip(),
                    "key_points": [str(x).strip() for x in s.get("key_points") or [] if str(x).strip()][:8],
                    "decisions": [str(x).strip() for x in s.get("decisions") or [] if str(x).strip()],
                    "open_questions": [str(x).strip() for x in s.get("open_questions") or [] if str(x).strip()],
                }
                if not summary["overview"]:
                    summary = None
                else:
                    summary = reconcile_summary(summary, items)
            except Exception as exc:
                log.warning("Summary call failed: %s", exc)
                warnings.append(f"Summary generation failed: {exc}")
        if summary is None:
            summary = fallback_summary(items, segments, meeting)
        by_route = {r: sum(1 for i in items if i["route"] == r) for r in ROUTES}
        summary["total_items"] = len(items)
        summary["by_route"] = by_route
        if client is not None:
            llm_calls = getattr(client, "calls", 0)

        progress(98, "Saving results")
        return {
            "schema_version": SCHEMA_VERSION,
            "meeting": {
                "job_id": meeting.get("job_id", ""),
                "session_name": meeting.get("session_name", ""),
                "started_at": meeting.get("started_at") or start.isoformat(),
                "timezone": tz_name,
            },
            "extraction_method": method,
            "model": model_label,
            "meeting_summary": summary,
            "extracted_items": items,
            "warnings": warnings,
            "processing": {"seconds": round(time.time() - t0, 2), "llm_calls": llm_calls},
        }

    def process_file(self, input_path: str | Path, output_path: str | Path,
                     on_progress: Optional[ProgressFn] = None) -> Dict[str, Any]:
        result = self.process(load_transcript(input_path), on_progress)
        out = Path(output_path)
        out.parent.mkdir(parents=True, exist_ok=True)
        tmp = out.with_name(out.name + ".tmp")
        try:
            tmp.write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")
            tmp.replace(out)
        finally:
            if tmp.exists():
                tmp.unlink()
        return result
