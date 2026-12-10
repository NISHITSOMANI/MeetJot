"""Rule-based extraction of person-specific action items (fallback path).

Every pattern uses named groups (?P<person>) / (?P<task>) so roles can never be
swapped, and word boundaries everywhere. Self-commitments ("I'll ...") are owned
by the segment speaker.
"""

from __future__ import annotations

import re
from typing import Optional, Tuple

# Capitalised words that start sentences but are not people.
NOT_PEOPLE = {
    "great", "okay", "ok", "sure", "so", "also", "and", "then", "yes", "yeah", "no", "well",
    "alright", "thanks", "thank", "hey", "hi", "hello", "please", "team", "everyone", "guys",
    "folks", "i", "we", "you", "they", "he", "she", "it", "this", "that", "who", "what", "which",
    "someone", "somebody", "anyone", "everybody", "nobody", "but", "now", "first", "next",
    "finally", "right", "good", "cool", "perfect", "agreed", "fine", "maybe", "perhaps", "if",
    "when", "let's", "lets", "our", "my", "the", "a", "an", "there", "here", "today", "tomorrow",
    "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "remote", "me",
}

_LEAD = r"^(?:(?:ok(?:ay)?|so|and|also|great|alright|all right|hey|right|now|then|sure)[,.]?\s+)*"
_NAME = r"(?P<person>[A-Z][a-z]+(?: [A-Z][a-z]+)?)"
_TASK = r"(?P<task>[^?.!]+)"

# (pattern, commitment, owner_mode)  owner_mode: person | speaker | none
PATTERNS = [
    (re.compile(_LEAD + _NAME + r",?\s+(?:can|could|would|will) you(?: please)?\s+" + _TASK), "requested", "person"),
    (re.compile(r"\b(?:can|could|would|will) you(?: please)?\s+" + _TASK + r",?\s+" + _NAME + r"\s*\?", re.I), "requested", "person"),
    (re.compile(_LEAD + _NAME + r",\s+please\s+" + _TASK), "requested", "person"),
    (re.compile(r"\bI(?:'ll| will|'m going to| am going to|'m gonna| can take care of| will take care of)"
                r"(?: go ahead and)?\s+(?!be\b|think\b|see\b|talk\b|bet\b|say\b|admit\b|wait\b|let you know\b)" + _TASK, re.I),
     "committed", "speaker"),
    (re.compile(r"\b(?:let me|I can)\s+(?P<task>(?:handle|take|update|fix|send|write|prepare|draft|create|check|review|follow up|set up|schedule)\b[^?.!]+)", re.I),
     "committed", "speaker"),
    (re.compile(r"\b" + _NAME + r" (?:is|will be|has been) (?:responsible for|in charge of|assigned to|the owner (?:of|for))\s+" + _TASK),
     "committed", "person"),
    (re.compile(r"\b" + _NAME + r" (?:will|is going to|is gonna|needs to|has to|should|must)\s+(?!be\b)" + _TASK),
     "requested", "person"),
    (re.compile(r"\bassign(?:ing|ed)?\s+(?P<task>[^?.!]+?)\s+to\s+" + _NAME + r"\b"), "requested", "person"),
    (re.compile(r"\b(?:can|could|would|will) you(?: please)?\s+" + _TASK, re.I), "requested", "none"),
    (re.compile(r"^please\s+" + _TASK, re.I), "requested", "none"),
]


def match_assignment(sentence: str, speaker: str) -> Optional[Tuple[str, Optional[str], str]]:
    """Return (task_text, owner, commitment) or None."""
    for rx, commitment, mode in PATTERNS:
        m = rx.search(sentence)
        if not m:
            continue
        owner: Optional[str] = None
        if mode == "person":
            person = m.group("person").strip()
            if person.split()[0].lower() in NOT_PEOPLE:
                continue
            owner = person
        elif mode == "speaker":
            owner = speaker or None
        task = m.group("task").strip()
        if len(task.split()) < 2:
            continue
        return task, owner, commitment
    return None


class AssignmentExtractor:
    """Back-compat wrapper around match_assignment."""

    def match(self, sentence: str, speaker: str = ""):
        return match_assignment(sentence, speaker)
