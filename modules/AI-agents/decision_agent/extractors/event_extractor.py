"""Rule-based detection of meetings/calls being scheduled - fallback path."""

from __future__ import annotations

import re
from typing import Optional

_PROPOSE = re.compile(
    r"\b(?:let's|let us|we should|we'll|we will|can we|shall we|i'll|i will|"
    r"(?:let's|i'll|we'll|please) (?:schedule|set up|book|plan)|schedule|set up|book)\b",
    re.I,
)
_EVENT_NOUN = re.compile(
    r"\b(?P<noun>(?:follow[- ]up|catch[- ]up|sync|status|planning|review|kick[- ]?off|design|demo|"
    r"one[- ]on[- ]one|1:1|stand[- ]?up|retro(?:spective)?)?\s*(?:call|meeting|sync|session|"
    r"catch[- ]up|stand[- ]?up|demo|review|retro|workshop|1:1|one[- ]on[- ]one)|meet(?:\s+up)?)\b",
    re.I,
)


def match_event(sentence: str) -> Optional[str]:
    """Return the event noun phrase (e.g. 'follow-up call') if the sentence
    schedules a meeting, else None. The caller requires a date phrase too."""
    if not _PROPOSE.search(sentence):
        return None
    m = _EVENT_NOUN.search(sentence)
    if not m:
        return None
    noun = " ".join(m.group("noun").split())
    return "Meeting" if noun.lower().startswith("meet") and len(noun) <= 7 else noun
