"""Rule-based extraction of decisions - fallback path."""

from __future__ import annotations

import re
from typing import Optional

_DECISION = re.compile(
    r"\b(?:we(?:'ve| have)? (?:decided|agreed)|it(?:'s| is| was) decided|the decision is|"
    r"(?:our|the) final decision is|we(?:'re| are) going (?:to go )?with|we will go with|"
    r"decision(?: made)?:)\s*(?:to|that|on)?\s+(?P<what>[^?!]+?)\s*(?:[.?!]|$)",
    re.I,
)


def match_decision(sentence: str) -> Optional[str]:
    m = _DECISION.search(sentence)
    if not m:
        return None
    what = m.group("what").strip()
    return what if len(what.split()) >= 2 else None


class DecisionExtractor:
    """Back-compat wrapper."""

    def match(self, sentence: str):
        return match_decision(sentence)
