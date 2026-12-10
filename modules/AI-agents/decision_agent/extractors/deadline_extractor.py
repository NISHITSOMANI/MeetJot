"""Finds date/time surface phrases inside a sentence (word-bounded).

It only returns the *surface text*; resolution to a real datetime happens in
dates.py, anchored to the meeting start. Bare numbers ("by 15 percent",
"review 3 bugs") never match because every alternative needs a date word.
"""

from __future__ import annotations

import re
from typing import Optional, Tuple

_WD = r"(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)"
_MON = (r"(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|"
        r"sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)")
_ORD = r"\d{1,2}(?:st|nd|rd|th)"
_TIME = r"(?:\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)|\d{1,2}:\d{2}|noon|midnight|\d{1,2} o'?clock)"
_PART = r"(?:morning|afternoon|evening|night)"
_NUM = r"(?:\d+|a|one|two|three|four|five|six|a couple of|a few)"

_CORE = (
    r"(?:end of (?:the )?(?:day|week|month|sprint|quarter)|end of (?:this|next) (?:week|month|sprint)|"
    r"eod|cob|close of business|"
    rf"(?:today|tonight|tomorrow)(?: {_PART})?|this {_PART}|"
    rf"(?:(?:this|next|coming|this coming) )?{_WD}(?: {_PART})?|"
    r"(?:this|next) (?:week|month)|"
    rf"in {_NUM} (?:days?|weeks?|months?)|"
    rf"{_MON} {_ORD}|{_MON} \d{{1,2}}\b|(?:the )?{_ORD}(?: of {_MON})?)"
)
_DATE_RE = re.compile(
    rf"(?P<prefix>\b(?:by|before|until|till|no later than|due(?: on| by)?|on|at|for|from)\s+)?"
    rf"(?P<core>\b{_CORE}(?:,?\s+(?:at\s+)?{_TIME})?|\bat\s+{_TIME}(?:\s+{_CORE})?)",
    re.I,
)
_DEADLINE_PREFIX = re.compile(r"\b(?:by|before|until|till|no later than|due)\b", re.I)


def find_date_phrase(sentence: str) -> Optional[Tuple[str, int, int, bool]]:
    """Return (surface_text, start, end, is_deadline) for the first date phrase."""
    m = _DATE_RE.search(sentence or "")
    if not m:
        return None
    prefix = m.group("prefix") or ""
    surface = (prefix + m.group("core")).strip()
    is_deadline = bool(_DEADLINE_PREFIX.match(prefix.strip())) if prefix else False
    # also pick up an immediately following "at 3pm" after a day phrase
    tail = re.match(rf"\s*,?\s*at\s+{_TIME}", sentence[m.end():], re.I)
    end = m.end() + (tail.end() if tail else 0)
    if tail:
        surface = sentence[m.start():end].strip()
    return surface, m.start(), end, is_deadline


class DeadlineExtractor:
    """Back-compat wrapper."""

    def find(self, sentence: str):
        return find_date_phrase(sentence)
