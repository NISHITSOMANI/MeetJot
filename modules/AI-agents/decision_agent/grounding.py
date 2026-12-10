"""Fuzzy grounding of extracted items against transcript segments (difflib only)."""

from __future__ import annotations

import re
from difflib import SequenceMatcher
from typing import Dict, List, Optional, Sequence, Tuple

GROUNDING_THRESHOLD = 0.6


def normalize(text: str) -> str:
    text = (text or "").lower().replace("%", " percent")
    text = re.sub(r"[^a-z0-9' ]+", " ", text)
    return " ".join(text.split())


_STOP = {"the", "a", "an", "to", "of", "for", "and", "or", "in", "on", "at", "by", "with", "about",
         "from", "into", "is", "are", "be", "we", "our", "it", "this", "that", "will", "can", "you",
         "your", "new", "all", "any", "up", "out", "have", "has", "do", "does"}


def _stems(text: str) -> List[str]:
    return [w[:5] for w in normalize(text).split() if len(w) >= 3 and w not in _STOP]


def title_support(title: str, text: str) -> float:
    """Fraction of the title's content words (5-char stems) present in `text`.
    Catches items whose quote is real but belongs to a different statement."""
    words = _stems(title)
    if not words:
        return 1.0
    have = set(_stems(text))
    return sum(1 for w in words if w in have) / len(words)


def best_sentence(probe: str, text: str) -> str:
    sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", text or "") if s.strip()]
    if not sentences:
        return text
    return max(sentences, key=lambda s: (title_support(probe, s), -len(s)))


def partial_ratio(needle: str, haystack: str) -> float:
    """Best SequenceMatcher ratio of the shorter string against any equally long
    window of the longer one (fuzzywuzzy-style partial_ratio, 0..1)."""
    a, b = normalize(needle), normalize(haystack)
    if not a or not b:
        return 0.0
    if len(a) > len(b):
        a, b = b, a
    if a in b:
        return 1.0
    best = SequenceMatcher(None, a, b).ratio()
    m = SequenceMatcher(None, a, b, autojunk=False)
    for block in m.get_matching_blocks():
        if block.size == 0:
            continue
        start = max(0, block.b - block.a)
        window = b[start:start + len(a)]
        r = SequenceMatcher(None, a, window).ratio()
        if r > best:
            best = r
            if best >= 0.995:
                break
    return best


def ground(quote: str, title: str, cited_ids: Sequence[str],
           segments_by_id: Dict[str, dict], ordered_ids: List[str]) -> Tuple[float, List[str]]:
    """Return (score, segment_ids). Looks at the cited segments (plus their direct
    neighbours, since models are often off by one); if nothing matches, searches
    all segments so a wrong id with a verbatim quote can be repaired."""
    probe = quote.strip() or title.strip()
    if not probe:
        return 0.0, []
    index = {sid: i for i, sid in enumerate(ordered_ids)}

    def score_ids(ids: List[str]) -> float:
        text = " ".join(segments_by_id[i]["text"] for i in ids if i in segments_by_id)
        return partial_ratio(probe, text)

    valid = [i for i in cited_ids if i in segments_by_id]
    best_score, best_ids = 0.0, []
    if valid:
        best_score, best_ids = score_ids(valid), valid
        if best_score < GROUNDING_THRESHOLD:
            for sid in valid:
                k = index[sid]
                for lo, hi in ((k - 1, k), (k, k + 1), (k - 1, k + 1)):
                    ids = ordered_ids[max(0, lo):hi + 1]
                    s = score_ids(ids)
                    if s > best_score:
                        best_score, best_ids = s, ids
    if best_score < GROUNDING_THRESHOLD:
        for k, sid in enumerate(ordered_ids):
            for ids in ([sid], ordered_ids[k:k + 2]):
                s = score_ids(ids)
                if s > best_score + 0.05:
                    best_score, best_ids = s, list(ids)
    # keep the ids that actually contain the quote
    if len(best_ids) > 1:
        single = [(partial_ratio(probe, segments_by_id[i]["text"]), i) for i in best_ids]
        single.sort(reverse=True)
        if single[0][0] >= best_score - 0.02:
            best_ids = [single[0][1]]
    return round(best_score, 3), best_ids
