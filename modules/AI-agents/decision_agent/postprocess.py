"""Post-processing shared by the LLM and rule-based paths: cleaning, owner
resolution, grounding, commitment/linguistic filtering, dedup, date
normalisation, deterministic routing and confidence scoring."""

from __future__ import annotations

import math
import re
from datetime import datetime
from difflib import SequenceMatcher
from typing import Any, Dict, List, Optional, Tuple

from dates import normalize_due, normalize_event
from extractors import priority_of
from extractors.assignment_extractor import match_assignment
from extractors.filters import (is_hypothetical, is_negated, is_non_request_question,
                                is_request_question)
from grounding import GROUNDING_THRESHOLD, best_sentence, ground, normalize, title_support
from schema import ITEM_TYPES, KEPT_COMMITMENTS, PRIORITIES

_NONE_WORDS = {"", "none", "null", "n/a", "na", "nobody", "no one", "unknown", "unassigned",
               "tbd", "team", "the team", "everyone", "we", "us", "all", "anyone", "someone"}
_SELF_WORDS = {"i", "me", "myself", "speaker", "the speaker", "i'll", "i will"}
_WORK_VERBS = re.compile(
    r"^(?:fix|update|write|rewrite|review|send|prepare|create|implement|deploy|test|investigate|"
    r"draft|finish|complete|build|design|set up|setup|configure|migrate|document|check|follow up|"
    r"share|schedule|book|organize|plan|research|analy[sz]e|clean up|refactor|add|remove|"
    r"handle|look into|submit|file|publish|release|contact|call|email|reach out|ask|order|"
    r"collect|compile|finalize|merge|upgrade|install|patch|resolve|debug|estimate|run|train)\b",
    re.I,
)
_EVENT_WORDS = re.compile(r"\b(?:call|meeting|sync|session|catch[- ]?up|stand[- ]?up|demo|review|retro|"
                          r"workshop|1:1|one[- ]on[- ]one|meet)\b", re.I)

# Tasks with no concrete object ("I'll take a look", "can you do that?") are not tickets.
_VAGUE_TASK = re.compile(
    r"^(?:take a (?:quick )?look(?: at (?:it|that|this))?|look into (?:it|that|this)|"
    r"(?:do|handle|check|fix|try|get|finish) (?:it|that|this|so)(?: done)?|work on (?:it|that|this)|"
    r"take care of (?:it|that|this)|get back to (?:you|him|her|them|everyone)|follow up|think about it|"
    r"see what i can do|let you know|keep (?:you|everyone) posted)"
    r"(?: (?:this|tomorrow|today|tonight|later|soon|afternoon|morning|evening|asap|then|first))*$",
    re.I,
)

_DECISION_LEAD = re.compile(r"^(?:we\s+)?(?:have\s+)?(?:decided?|agreed?|agreement)\s+(?:to|that|on)\s+", re.I)

COMMITMENT_WEIGHT = {"committed": 1.0, "requested": 0.9, "proposed": 0.6}


def _s(v: Any) -> str:
    return v.strip() if isinstance(v, str) else ""


def _mmss(seconds: float) -> str:
    s = max(0, int(seconds or 0))
    m, s = divmod(s, 60)
    return f"{m:02d}:{s:02d}"


def _norm_id(raw: Any) -> str:
    """'u011' / 'U11' / 11 -> 'u0011' (small models often drop leading zeros)."""
    m = re.fullmatch(r"\s*[uU]?0*(\d{1,6})\s*", str(raw))
    return f"u{int(m.group(1)):04d}" if m else str(raw)


def resolve_owner(raw: Any, speaker: str, speakers: List[str]) -> Optional[str]:
    owner = _s(raw)
    low = owner.lower()
    if low in _NONE_WORDS:
        return None
    if low in _SELF_WORDS:
        return speaker or None
    if low in {"you", "the other party", "other party", "listener"}:
        others = [s for s in speakers if s and s != speaker]
        return others[0] if len(others) == 1 else None
    owner = re.sub(r"^(?:mr|ms|mrs|dr)\.?\s+", "", owner, flags=re.I)
    return owner[:60] or None


_DURATION = re.compile(r"\bfor (?:(?P<n>\d+|an?|one|two|half an?)\s*(?P<u>hours?|hrs?|minutes?|mins?)|(?P<half>half an hour))\b", re.I)


def duration_from_text(text: str) -> Optional[int]:
    m = _DURATION.search(text or "")
    if not m:
        return None
    if m.group("half") or (m.group("n") or "").lower().startswith("half"):
        return 30
    n = {"a": 1, "an": 1, "one": 1, "two": 2}.get(m.group("n").lower(), None) or int(m.group("n"))
    return n * 60 if m.group("u").lower().startswith("h") else n


def _clean_title(title: str) -> str:
    t = re.sub(r"\s+", " ", title).strip(" .,;:-\"'")
    return t[:1].upper() + t[1:] if t else t


def _title_key(t: str) -> str:
    return " ".join(w for w in normalize(t).split() if w not in {"the", "a", "an", "to", "of", "for", "and"})


def logprob_conf(segs: List[Dict[str, Any]]) -> float:
    vals = [s.get("avg_logprob") for s in segs if isinstance(s.get("avg_logprob"), (int, float))]
    if not vals:
        return 0.7  # unknown ASR quality (e.g. legacy transcript)
    return max(0.0, min(1.0, math.exp(sum(vals) / len(vals))))


def confidence(item: Dict[str, Any], grounding_score: float, segs: List[Dict[str, Any]]) -> float:
    c = COMMITMENT_WEIGHT.get(item["commitment"], 0.5)
    asr = logprob_conf(segs)
    if item["type"] == "task":
        has_owner = 1.0 if item["owner"] else 0.0
        has_date = 1.0 if (item.get("due") or {}).get("iso") else 0.0
        score = 0.35 * grounding_score + 0.2 * c + 0.15 * has_owner + 0.1 * has_date + 0.2 * asr
    elif item["type"] == "event":
        ev = item.get("event") or {}
        has_time = 1.0 if ev.get("start_iso") else (0.5 if ev.get("date") else 0.0)
        score = 0.35 * grounding_score + 0.15 * c + 0.3 * has_time + 0.2 * asr
    else:
        score = 0.55 * grounding_score + 0.2 * c + 0.25 * asr
    return round(max(0.0, min(1.0, score)), 3)


def band(score: float) -> str:
    return "high" if score >= 0.75 else ("review" if score >= 0.5 else "low")


def route(item: Dict[str, Any]) -> str:
    """Deterministic routing (contract):
    task with owner or work verb -> jira; event with a date/time -> calendar;
    everything else (decision, open question, undated event) -> summary_only."""
    t = item["type"]
    if t == "task":
        if item.get("owner") or _WORK_VERBS.search(item["title"]):
            return "jira"
        return "summary_only"
    if t == "event":
        ev = item.get("event") or {}
        return "calendar" if (ev.get("start_iso") or ev.get("date")) else "summary_only"
    return "summary_only"


def _description(item: Dict[str, Any], speaker: str) -> str:
    who = speaker or "a participant"
    if item["type"] == "task":
        if item["commitment"] == "committed":
            if item["owner"] and item["owner"] == speaker:
                return f"{who} committed to this during the meeting."
            return f"Assigned during the meeting (stated by {who})."
        if item["commitment"] == "requested":
            return f"Requested by {who} during the meeting."
        return f"Proposed by {who} during the meeting."
    if item["type"] == "event":
        return f"Meeting proposed by {who}."
    if item["type"] == "decision":
        return f"Decision recorded during the meeting (stated by {who})."
    return f"Question raised by {who}; not resolved in the meeting."


def _linguistic_reject(item: Dict[str, Any], sentence_text: str) -> Optional[str]:
    """Safety net on top of the model's own commitment label."""
    if item["type"] in ("task", "event"):
        if is_negated(item["quote"]):
            return "negated"
        if is_hypothetical(item["quote"]) and not (item.get("due_text") or item.get("event_time_text")) \
                and item["commitment"] != "committed":
            return "hypothetical"
    if item["type"] == "task" and is_non_request_question(item["quote"]) and not item.get("owner"):
        return "information question"
    return None


def process_candidates(raw_items: List[Dict[str, Any]], segments: List[Dict[str, Any]],
                       meeting_start: datetime, tz_name: str, warnings: List[str]) -> List[Dict[str, Any]]:
    by_id = {s["id"]: s for s in segments}
    ordered = [s["id"] for s in segments]
    speakers = sorted({s.get("speaker") for s in segments if s.get("speaker")})
    kept: List[Dict[str, Any]] = []
    rejected = 0

    for raw in raw_items:
        typ = _s(raw.get("type")).lower().replace(" ", "_")
        if typ in ("action", "action_item", "assignment"):
            typ = "task"
        if typ in ("question",):
            typ = "open_question"
        if typ not in ITEM_TYPES:
            continue
        title = _clean_title(_s(raw.get("title")))
        if len(title) < 3:
            continue
        if typ == "task" and _VAGUE_TASK.match(normalize(title)):
            continue
        commitment = _s(raw.get("commitment")).lower() or "proposed"
        if commitment not in KEPT_COMMITMENTS:
            rejected += 1
            continue
        quote = _s(raw.get("quote"))
        ids = [_norm_id(i) for i in (raw.get("segment_ids") or []) if isinstance(i, (str, int))]
        score, ids = ground(quote, title, ids, by_id, ordered)
        if score < GROUNDING_THRESHOLD or not ids:
            rejected += 1
            continue
        segs = [by_id[i] for i in ids]
        # The quote must actually be about the title (models sometimes attach the
        # right title to the wrong line). Re-cite the best supporting line or drop.
        support_text = " ".join(s["text"] for s in segs)
        if typ != "open_question" and title_support(title, support_text) < 0.5:
            best = max(segments, key=lambda s: title_support(title, s["text"]))
            if title_support(title, best["text"]) >= 0.6:
                segs, ids = [best], [best["id"]]
                quote = best_sentence(title, best["text"])
                score = max(GROUNDING_THRESHOLD, round(title_support(title, best["text"]) * 0.9, 3))
            else:
                rejected += 1
                continue
        speaker = segs[0].get("speaker") or ""
        if not quote:
            quote = segs[0]["text"]
        priority = _s(raw.get("priority")).capitalize()
        # A "decision" that is really a request/assignment ("Priya, can you fix X?")
        if typ == "decision" and (commitment == "requested" or is_request_question(quote)
                                  or _s(raw.get("owner")).lower() not in _NONE_WORDS):
            typ = "task"
        if typ == "decision":
            title = _clean_title(_DECISION_LEAD.sub("", title)) or title
        item = {
            "type": typ,
            "title": title,
            "owner": resolve_owner(raw.get("owner"), speaker, speakers) if typ == "task" else None,
            "commitment": commitment,
            "priority": priority if priority in PRIORITIES else priority_of(" ".join(x["text"] for x in segs)),
            "quote": quote,
            "due_text": _s(raw.get("due_text")),
            "event_time_text": _s(raw.get("event_time_text")),
        }
        if typ == "task" and not item["owner"]:
            # model left the owner empty: recover "Priya, can you ..." / "I'll ..." from the quote
            hit = match_assignment(quote, speaker)
            if hit and hit[1]:
                item["owner"] = hit[1]
        # Event mislabelled as task ("Let's have a call next Tuesday at 3pm")
        if typ == "task" and not item["owner"] and _EVENT_WORDS.search(title) and \
                (item["event_time_text"] or item["due_text"]) and not _WORK_VERBS.search(title):
            item["type"] = typ = "event"
            item["event_time_text"] = item["event_time_text"] or item["due_text"]
            item["due_text"] = ""
        reason = _linguistic_reject(item, " ".join(s["text"] for s in segs))
        if reason:
            rejected += 1
            continue

        due = normalize_due(item["due_text"], meeting_start, tz_name) if typ in ("task", "decision") else None
        event = None
        if typ == "event":
            dur = raw.get("event_duration_min") or duration_from_text(" ".join(x["text"] for x in segs))
            event = normalize_event(item["event_time_text"] or item["due_text"], meeting_start, tz_name,
                                    dur if isinstance(dur, int) and dur > 0 else None)
        item["due"] = due
        item["event"] = event
        item["evidence"] = [{"segment_id": s["id"], "quote": quote if k == 0 else s["text"],
                             "speaker": s.get("speaker") or "", "start": s.get("start", 0)}
                            for k, s in enumerate(segs)]
        item["speaker"] = speaker
        item["timestamp"] = segs[0].get("start", 0)
        item["confidence_score"] = confidence(item, score, segs)
        item["grounding_score"] = score
        kept.append(item)

    if rejected:
        warnings.append(f"{rejected} candidate item(s) rejected (ungrounded, negated or hypothetical)")
    items = dedup(kept)
    items.sort(key=lambda i: (i["timestamp"], ITEM_TYPES.index(i["type"])))
    return [finalize(i, k) for k, i in enumerate(items, 1)]


def dedup(items: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    for it in sorted(items, key=lambda i: -i["confidence_score"]):
        dup = None
        for o in out:
            if o["type"] != it["type"]:
                continue
            if o["owner"] and it["owner"] and o["owner"].lower() != it["owner"].lower():
                continue
            a, b = _title_key(o["title"]), _title_key(it["title"])
            sim = SequenceMatcher(None, a, b).ratio()
            same_seg = {e["segment_id"] for e in o["evidence"]} & {e["segment_id"] for e in it["evidence"]}
            if sim >= 0.8 or (same_seg and sim >= 0.6):
                dup = o
                break
        if dup is None:
            out.append(it)
            continue
        # merge: keep the best item, fill gaps from the duplicate
        for key in ("owner", "due", "event"):
            if not dup.get(key) and it.get(key):
                dup[key] = it[key]
        seen = {e["segment_id"] for e in dup["evidence"]}
        dup["evidence"] += [e for e in it["evidence"] if e["segment_id"] not in seen]
    return out


def finalize(item: Dict[str, Any], n: int) -> Dict[str, Any]:
    item["route"] = route(item)
    if item["type"] != "task":
        item["owner"] = None
    if item["type"] == "event":
        item["due"] = None
    score = item["confidence_score"]
    return {
        "id": f"item-{n}",
        "type": item["type"],
        "title": item["title"],
        "text": item["title"],
        "description": _description(item, item["speaker"]),
        "owner": item["owner"],
        "due": item.get("due"),
        "event": item.get("event"),
        "commitment": item["commitment"],
        "priority": item["priority"],
        "route": item["route"],
        "confidence": band(score),
        "confidence_score": score,
        "evidence": item["evidence"],
        "speaker": item["speaker"],
        "timestamp": item["timestamp"],
    }


def fallback_summary(items: List[Dict[str, Any]], segments: List[Dict[str, Any]],
                     meeting: Dict[str, Any]) -> Dict[str, Any]:
    tasks = [i for i in items if i["type"] == "task"]
    events = [i for i in items if i["type"] == "event"]
    parts = []
    if tasks:
        parts.append(f"{len(tasks)} action item{'s' if len(tasks) != 1 else ''}")
    if events:
        parts.append(f"{len(events)} meeting{'s' if len(events) != 1 else ''} to schedule")
    decisions = [i["title"] for i in items if i["type"] == "decision"]
    if decisions:
        parts.append(f"{len(decisions)} decision{'s' if len(decisions) != 1 else ''}")
    speakers = sorted({s.get("speaker") for s in segments if s.get("speaker")})
    name = meeting.get("session_name") or "The meeting"
    if not segments:
        overview = "No speech was detected in this recording."
    elif parts:
        overview = f"{name} with {', '.join(speakers)}: " + ", ".join(parts) + " identified."
    else:
        overview = f"{name} with {', '.join(speakers)}: no action items were identified."
    key_points = []
    for i in tasks + events:
        s = i["title"]
        if i.get("owner"):
            s += f" ({i['owner']})"
        if (i.get("due") or {}).get("text"):
            s += f" - {i['due']['text']}"
        elif (i.get("event") or {}).get("text"):
            s += f" - {i['event']['text']}"
        key_points.append(s)
    return {"overview": overview, "key_points": key_points[:8], "decisions": decisions,
            "open_questions": [i["title"] for i in items if i["type"] == "open_question"]}


def reconcile_summary(summary: Dict[str, Any], items: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Keep the LLM summary consistent with the validated items: decisions must not
    list tasks/events, and every extracted decision appears once."""
    def similar(a: str, b: str) -> bool:
        ka, kb = _title_key(a), _title_key(b)
        return bool(ka and kb) and (SequenceMatcher(None, ka, kb).ratio() >= 0.6 or ka in kb or kb in ka)

    actions = [i["title"] for i in items if i["type"] in ("task", "event")]
    item_decisions = [i["title"] for i in items if i["type"] == "decision"]
    llm_decisions = [d for d in summary.get("decisions") or [] if not any(similar(d, a) for a in actions)]
    merged = list(item_decisions)
    for d in llm_decisions:
        if not any(similar(d, m) for m in merged):
            merged.append(_clean_title(_DECISION_LEAD.sub("", d)))
    summary["decisions"] = merged
    item_questions = [i["title"] for i in items if i["type"] == "open_question"]
    questions = list(summary.get("open_questions") or [])
    for q in item_questions:
        if not any(similar(q, x) for x in questions):
            questions.append(q)
    summary["open_questions"] = questions
    return summary
