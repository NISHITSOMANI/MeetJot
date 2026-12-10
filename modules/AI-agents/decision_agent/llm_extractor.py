"""LLM structured extraction through a local Ollama server.

Uses POST /api/chat with `format` = JSON schema (constrained decoding),
temperature 0.1, stream=false. Availability (server reachable + model pulled)
is checked with GET /api/tags so the caller can fall back to rules.
"""

from __future__ import annotations

import json
import logging
import time
from typing import Any, Callable, Dict, List, Optional, Tuple

import httpx

from schema import EXTRACTION_SCHEMA, SUMMARY_SCHEMA

log = logging.getLogger("decision.llm")

DEFAULT_MODEL = "qwen2.5:3b-instruct"
DEFAULT_URL = "http://127.0.0.1:11434"
CALL_TIMEOUT_S = 180.0
LOAD_TIMEOUT_S = 300.0  # cold model load (disk -> RAM) gets its own budget
WINDOW_TOKENS = 3500
OVERLAP_SEGMENTS = 2
CHARS_PER_TOKEN = 4
NUM_CTX = 8192


class LLMUnavailable(RuntimeError):
    pass


# --------------------------------------------------------------------------- #
# Prompts
# --------------------------------------------------------------------------- #
EXTRACTION_SYSTEM = """You read meeting transcripts and list every action item, scheduled meeting, decision and unresolved question.

Transcript lines look like: [u0007 | Speaker | mm:ss] text   ("Remote" = the other people on the call)

Go through the transcript line by line. For each line, ask: does someone commit to or get asked to do work? Is a meeting being scheduled? Was something decided? A single line can contain several items.

type:
- task = work someone will do ("I'll update X", "Priya, can you fix Y?", "we need to send Z").
- event = a meeting/call being scheduled for a day/time ("let's have a call next Tuesday at 3pm").
- decision = something decided/agreed ("we decided to ...", "we'll go with ...").
- open_question = an important question left unanswered.
owner (tasks): "I'll/I will ..." => that line's Speaker. A named person asked to do it => that name. Otherwise "".
due_text: deadline words as spoken ("by Friday"), else "". event_time_text: day/time words as spoken for events, else "".
commitment: committed (speaker promises) | requested (someone is asked) | proposed (suggestion) | hypothetical (maybe/someday/could, not agreed) | negated (not needed / won't be done).
segment_ids: id of the line. quote: the supporting words copied exactly from that line.

Never list: greetings or small talk (even with "today"), statistics or status facts ("revenue grew 15 percent"), information questions ("what about X?"), acknowledgements ("sure, no problem")."""

FEWSHOT_USER = """[u0001 | Alex | 00:02] Morning! Hope everyone had a good weekend. Busy day today.
[u0002 | Remote | 00:09] Morning. Conversions are up 20% this week. What about the outage?
[u0003 | Alex | 00:15] Nice. Sam, could you send the invoice to the client by Monday?
[u0004 | Remote | 00:21] Sure. I don't think we need a new vendor though.
[u0005 | Alex | 00:26] Agreed, we'll stay with the current vendor. I'll draft the Q3 report by tomorrow.
[u0006 | Remote | 00:33] Maybe one day we could automate reporting.
[u0007 | Alex | 00:40] Let's do a design review on Thursday at 11am."""

FEWSHOT_ASSISTANT = """{"items":[
{"type":"task","title":"Send the invoice to the client","owner":"Sam","due_text":"by Monday","event_time_text":"","commitment":"requested","segment_ids":["u0003"],"quote":"Sam, could you send the invoice to the client by Monday?"},
{"type":"task","title":"Hire a new vendor","owner":"","due_text":"","event_time_text":"","commitment":"negated","segment_ids":["u0004"],"quote":"I don't think we need a new vendor"},
{"type":"decision","title":"Stay with the current vendor","owner":"","due_text":"","event_time_text":"","commitment":"committed","segment_ids":["u0005"],"quote":"we'll stay with the current vendor"},
{"type":"task","title":"Draft the Q3 report","owner":"Alex","due_text":"by tomorrow","event_time_text":"","commitment":"committed","segment_ids":["u0005"],"quote":"I'll draft the Q3 report by tomorrow"},
{"type":"task","title":"Automate reporting","owner":"","due_text":"","event_time_text":"","commitment":"hypothetical","segment_ids":["u0006"],"quote":"Maybe one day we could automate reporting."},
{"type":"event","title":"Design review","owner":"","due_text":"","event_time_text":"on Thursday at 11am","commitment":"proposed","segment_ids":["u0007"],"quote":"Let's do a design review on Thursday at 11am."}
]}"""

SUMMARY_SYSTEM = """You write a brief, factual summary of a meeting transcript. Use only information stated in the transcript; never invent names, numbers or dates.
- overview: 1-3 sentences on what the meeting covered.
- key_points: up to 6 short strings with the main points discussed (facts, updates, plans).
- decisions: ONLY things the group explicitly decided or agreed on ("we decided to ..."). Tasks and requests are NOT decisions. May be empty.
- open_questions: questions raised but not answered in the meeting. May be empty.
Ignore greetings and small talk. Do not present ideas that were rejected or only mentioned as "maybe someday" as plans."""


# --------------------------------------------------------------------------- #
# Client
# --------------------------------------------------------------------------- #
class OllamaClient:
    def __init__(self, base_url: str = DEFAULT_URL, model: str = DEFAULT_MODEL,
                 timeout: float = CALL_TIMEOUT_S, transport: Optional[httpx.BaseTransport] = None):
        self.base_url = base_url.rstrip("/")
        self.model = model
        self.timeout = timeout
        self._client = httpx.Client(base_url=self.base_url, transport=transport, timeout=timeout,
                                    trust_env=False)
        self.calls = 0

    def check_available(self) -> None:
        """Raise LLMUnavailable unless the server is up and the model is pulled."""
        try:
            r = self._client.get("/api/tags", timeout=5.0)
            r.raise_for_status()
            names = {m.get("name") for m in r.json().get("models", [])} | \
                    {m.get("model") for m in r.json().get("models", [])}
        except Exception as exc:
            raise LLMUnavailable(f"Ollama not reachable at {self.base_url}: {exc}") from exc
        wanted = {self.model, self.model if ":" in self.model else self.model + ":latest"}
        if not names & wanted:
            raise LLMUnavailable(f"Ollama model '{self.model}' is not installed (have: {sorted(n for n in names if n)})")

    def preload(self, timeout: float = LOAD_TIMEOUT_S) -> None:
        """Load the model into memory (POST /api/generate without a prompt) so the
        cold-start cost is not charged to the first extraction call's timeout."""
        t = time.time()
        try:
            r = self._client.post("/api/generate", json={"model": self.model, "keep_alive": "10m",
                                                         "options": {"num_ctx": NUM_CTX}},
                                  timeout=timeout)
            r.raise_for_status()
        except httpx.TimeoutException as exc:
            raise LLMUnavailable(f"Loading Ollama model timed out after {timeout:.0f}s") from exc
        except httpx.HTTPError as exc:
            raise LLMUnavailable(f"Loading Ollama model failed: {exc}") from exc
        log.info("model ready in %.1fs", time.time() - t)

    def chat_json(self, system: str, user: str, schema: Dict[str, Any], num_predict: int = 2048,
                  examples: Optional[List[Tuple[str, str]]] = None) -> Dict[str, Any]:
        messages = [{"role": "system", "content": system}]
        for ex_user, ex_assistant in examples or []:
            messages += [{"role": "user", "content": ex_user}, {"role": "assistant", "content": ex_assistant}]
        messages.append({"role": "user", "content": user})
        body = {
            "model": self.model,
            "messages": messages,
            "format": schema,
            "stream": False,
            "keep_alive": "10m",
            "options": {"temperature": 0.1, "num_ctx": NUM_CTX, "num_predict": num_predict, "seed": 7},
        }
        t = time.time()
        self.calls += 1
        try:
            r = self._client.post("/api/chat", json=body, timeout=self.timeout)
            r.raise_for_status()
            j = r.json()
            content = j["message"]["content"]
            log.info("ollama stats: load %.1fs, prompt %s tok in %.1fs, output %s tok in %.1fs",
                     j.get("load_duration", 0) / 1e9, j.get("prompt_eval_count"),
                     j.get("prompt_eval_duration", 0) / 1e9, j.get("eval_count"),
                     j.get("eval_duration", 0) / 1e9)
        except httpx.TimeoutException as exc:
            raise LLMUnavailable(f"Ollama call timed out after {self.timeout:.0f}s") from exc
        except httpx.HTTPError as exc:
            raise LLMUnavailable(f"Ollama call failed: {exc}") from exc
        log.info("LLM call %d took %.1fs", self.calls, time.time() - t)
        try:
            return json.loads(content)
        except json.JSONDecodeError as exc:
            raise ValueError(f"LLM returned invalid JSON: {content[:200]!r}") from exc

    def close(self) -> None:
        self._client.close()


# --------------------------------------------------------------------------- #
# Windowing / extraction
# --------------------------------------------------------------------------- #
def _mmss(seconds: float) -> str:
    s = max(0, int(seconds or 0))
    h, rem = divmod(s, 3600)
    m, s = divmod(rem, 60)
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m:02d}:{s:02d}"


def format_segment(seg: Dict[str, Any]) -> str:
    return f"[{seg['id']} | {seg.get('speaker') or 'Unknown'} | {_mmss(seg.get('start', 0))}] {seg.get('text', '').strip()}"


def make_windows(segments: List[Dict[str, Any]], window_tokens: int = WINDOW_TOKENS,
                 overlap: int = OVERLAP_SEGMENTS) -> List[List[Dict[str, Any]]]:
    budget = window_tokens * CHARS_PER_TOKEN
    windows: List[List[Dict[str, Any]]] = []
    i = 0
    while i < len(segments):
        size, j = 0, i
        while j < len(segments) and (size + len(format_segment(segments[j])) + 1 <= budget or j == i):
            size += len(format_segment(segments[j])) + 1
            j += 1
        windows.append(segments[i:j])
        if j >= len(segments):
            break
        i = max(j - overlap, i + 1)
    return windows


def extract_items(client: OllamaClient, segments: List[Dict[str, Any]], meeting: Dict[str, Any],
                  on_progress: Optional[Callable[[float, str], None]] = None) -> List[Dict[str, Any]]:
    windows = make_windows(segments)
    out: List[Dict[str, Any]] = []
    for k, win in enumerate(windows, 1):
        if on_progress:
            on_progress((k - 1) / max(1, len(windows)), f"Extracting action items ({k}/{len(windows)})")
        # Same shape as the few-shot example: transcript lines only.
        user = "\n".join(format_segment(s) for s in win)
        data = client.chat_json(EXTRACTION_SYSTEM, user, EXTRACTION_SCHEMA,
                                examples=[(FEWSHOT_USER, FEWSHOT_ASSISTANT)])
        items = data.get("items") if isinstance(data, dict) else None
        log.info("window %d/%d: %d raw item(s)", k, len(windows), len(items or []))
        log.info("raw items: %s", json.dumps(items, ensure_ascii=False))
        for it in items or []:
            if isinstance(it, dict):
                out.append(it)
    return out


def summarize(client: OllamaClient, segments: List[Dict[str, Any]], meeting: Dict[str, Any],
              items: List[Dict[str, Any]], max_chars: int = 5000 * CHARS_PER_TOKEN) -> Dict[str, Any]:
    lines = [f"{s.get('speaker')}: {s.get('text', '').strip()}" for s in segments]
    text = "\n".join(lines)
    if len(text) > max_chars:  # long meeting: keep head and tail, items cover the middle
        half = max_chars // 2
        text = text[:half] + "\n[...]\n" + text[-half:]
    item_lines = "\n".join(f"- ({i['type']}) {i['title']}" + (f" - owner {i['owner']}" if i.get("owner") else "")
                           for i in items)
    user = (f"Meeting: {meeting.get('session_name') or 'Untitled'}\n\nTranscript:\n{text}\n\n"
            f"Action items already extracted (for reference):\n{item_lines or '- none'}")
    data = client.chat_json(SUMMARY_SYSTEM, user, SUMMARY_SCHEMA, num_predict=800)
    if not isinstance(data, dict):
        raise ValueError("summary is not an object")
    return data
