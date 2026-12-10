"""Sentence-level linguistic filters shared by the rule extractor and the LLM
post-processing: negation, hypotheticals/hedges and non-request questions."""

from __future__ import annotations

import re

_NEGATION = re.compile(
    r"\b(?:don'?t|do not|doesn'?t|does not|didn'?t|did not|won'?t|will not|wouldn'?t|"
    r"shouldn'?t|should not|can'?t|cannot|can not|isn'?t|aren'?t|not going to|no need to|"
    r"never|no longer|not necessary|unnecessary|there'?s no point|let'?s not|we'?re not)\b",
    re.I,
)
# Negations that still carry an instruction ("don't forget to send the deck").
_NEGATION_EXCEPTIONS = re.compile(
    r"\b(?:don'?t forget|do not forget|make sure (?:you )?don'?t|can'?t wait|not only|"
    r"why don'?t you|why don'?t we|if you don'?t mind)\b",
    re.I,
)
_HYPOTHETICAL = re.compile(
    r"\b(?:maybe|perhaps|possibly|someday|some day|one day|eventually|at some point|"
    r"in the future|might|what if|in theory|ideally|hypothetically|if we ever|"
    r"would be nice|could potentially|i wonder|not now)\b",
    re.I,
)
_REQUEST_QUESTION = re.compile(
    r"\b(?:can|could|would|will) (?:you|someone|somebody|anyone|we)\b|"
    r"\b(?:shall|should) we\b|\bhow about (?:we|you)\b|\bwhy don'?t (?:you|we)\b|"
    r"\b(?:are|is) (?:you|someone) (?:able|going) to\b",
    re.I,
)
_SENT_SPLIT = re.compile(r"(?<=[.!?])\s+(?=[A-Z0-9\"'])")


def split_sentences(text: str):
    return [s.strip() for s in _SENT_SPLIT.split(text or "") if s.strip()]


def is_negated(sentence: str) -> bool:
    if not _NEGATION.search(sentence):
        return False
    stripped = _NEGATION_EXCEPTIONS.sub("", sentence)
    return bool(_NEGATION.search(stripped))


def is_hypothetical(sentence: str) -> bool:
    return bool(_HYPOTHETICAL.search(sentence))


def is_question(sentence: str) -> bool:
    return sentence.strip().endswith("?")


def is_request_question(sentence: str) -> bool:
    """A question that is really a request ("Can you fix X by Friday?")."""
    return is_question(sentence) and bool(_REQUEST_QUESTION.search(sentence))


def is_non_request_question(sentence: str) -> bool:
    return is_question(sentence) and not _REQUEST_QUESTION.search(sentence)
