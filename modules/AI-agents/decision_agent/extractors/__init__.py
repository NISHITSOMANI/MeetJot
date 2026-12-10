"""Rule-based fallback extractor (used only when Ollama/the LLM is unavailable).

extract_candidates(segments) returns candidates in the same intermediate form
the LLM path produces, so both share grounding/date/routing post-processing:

    {"type", "title", "owner", "due_text", "event_time_text", "event_duration_min",
     "commitment", "priority", "segment_ids", "quote"}
"""

from __future__ import annotations

import re
from typing import Any, Dict, List

from .assignment_extractor import match_assignment
from .deadline_extractor import find_date_phrase
from .decision_extractor import match_decision
from .event_extractor import match_event
from .filters import (is_hypothetical, is_negated, is_non_request_question,
                      split_sentences)
from .task_extractor import match_team_task

_HIGH = re.compile(r"\b(?:urgent(?:ly)?|asap|as soon as possible|critical|immediately|top priority|"
                   r"high priority|blocker|blocking)\b", re.I)
_LOW = re.compile(r"\b(?:low priority|when you get a chance|no rush|nice to have|whenever)\b", re.I)


def priority_of(sentence: str) -> str:
    if _HIGH.search(sentence):
        return "High"
    if _LOW.search(sentence):
        return "Low"
    return "Medium"


def clean_title(task: str, date_span: str = "") -> str:
    t = task
    if date_span:
        t = re.sub(re.escape(date_span), " ", t, flags=re.I)
    t = re.sub(r"\b(?:please|for me|for us|as well|too)\b", " ", t, flags=re.I)
    t = re.sub(r"\s+", " ", t).strip(" ,;:-")
    t = re.sub(r"\b(?:by|before|until|on|at|due)$", "", t, flags=re.I).strip(" ,;:-")
    words = t.split()
    if len(words) > 14:
        t = " ".join(words[:14])
    return t[:1].upper() + t[1:] if t else t


def _candidate(type_, title, owner, sentence, seg, commitment, due_text="", event_text=""):
    return {
        "type": type_,
        "title": title,
        "owner": owner,
        "due_text": due_text,
        "event_time_text": event_text,
        "event_duration_min": None,
        "commitment": commitment,
        "priority": priority_of(sentence),
        "segment_ids": [seg["id"]],
        "quote": sentence,
    }


def extract_candidates(segments: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    for seg in segments:
        speaker = seg.get("speaker") or ""
        for sentence in split_sentences(seg.get("text", "")):
            if is_negated(sentence) or is_hypothetical(sentence):
                continue
            date = find_date_phrase(sentence)
            date_text = date[0] if date else ""

            noun = match_event(sentence)
            if noun and date:
                purpose = re.search(r"\bto (?P<p>(?:review|discuss|go over|walk through|sync on|plan|finalize|demo)\b[^.?!]*)", sentence, re.I)
                title = noun[:1].upper() + noun[1:]
                if purpose:
                    title += " to " + clean_title(purpose.group("p"), date_text).lower()
                out.append(_candidate("event", title, None, sentence, seg, "proposed", event_text=date_text))
                continue

            what = match_decision(sentence)
            if what:
                out.append(_candidate("decision", clean_title(what), None, sentence, seg, "committed"))
                continue

            if is_non_request_question(sentence):
                continue

            hit = match_assignment(sentence, speaker) or match_team_task(sentence)
            if hit:
                task, owner, commitment = hit
                if noun:  # "let's have a call" without a date: not a ticket
                    continue
                title = clean_title(task, date_text)
                if len(title.split()) < 2:
                    continue
                out.append(_candidate("task", title, owner, sentence, seg, commitment, due_text=date_text))
    return out
