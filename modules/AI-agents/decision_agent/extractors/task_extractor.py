"""Rule-based extraction of team-level tasks ("we need to ...") - fallback path."""

from __future__ import annotations

import re
from typing import Optional, Tuple

_TEAM = re.compile(
    r"\b(?:we need to|we have to|we must|we should|we've got to|we have got to|"
    r"action item(?: is)?:?|to-?do:?|let's|let us)\s+(?!not\b)(?P<task>[^?.!]+)",
    re.I,
)


def match_team_task(sentence: str) -> Optional[Tuple[str, Optional[str], str]]:
    """Return (task_text, owner=None, commitment='proposed') or None."""
    m = _TEAM.search(sentence)
    if not m:
        return None
    task = m.group("task").strip()
    if len(task.split()) < 2:
        return None
    return task, None, "proposed"


class TaskExtractor:
    """Back-compat wrapper."""

    def match(self, sentence: str):
        return match_team_task(sentence)
