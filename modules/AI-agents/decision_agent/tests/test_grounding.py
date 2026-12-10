from grounding import ground, partial_ratio

SEGS = [
    {"id": "u0001", "text": "Good morning everyone. How is everyone doing today?"},
    {"id": "u0002", "text": "Priya, can you fix the password reset flow by Friday?"},
    {"id": "u0003", "text": "Great. I'll update the API docs by end of next week."},
]
BY_ID = {s["id"]: s for s in SEGS}
ORDER = [s["id"] for s in SEGS]


def test_partial_ratio_substring_and_paraphrase():
    assert partial_ratio("fix the password reset flow", SEGS[1]["text"]) == 1.0
    assert partial_ratio("can you fix the pasword reset flow", SEGS[1]["text"]) > 0.9
    assert partial_ratio("deploy the billing service to production", SEGS[1]["text"]) < 0.6


def test_ground_accepts_cited_segment():
    score, ids = ground("I'll update the API docs", "", ["u0003"], BY_ID, ORDER)
    assert score >= 0.95 and ids == ["u0003"]


def test_ground_repairs_wrong_id():
    score, ids = ground("Priya, can you fix the password reset flow by Friday?", "", ["u0001"], BY_ID, ORDER)
    assert score >= 0.95 and ids == ["u0002"]


def test_ground_rejects_hallucination():
    score, _ = ground("We will migrate the database to Postgres next month", "", ["u0002"], BY_ID, ORDER)
    assert score < 0.6


def test_title_support_detects_wrong_line():
    from grounding import title_support
    assert title_support("Update the API docs", SEGS[2]["text"]) == 1.0
    assert title_support("Postpone the mobile release", SEGS[1]["text"]) == 0.0


def test_wrong_quote_is_recited_to_supporting_line():
    from dates import parse_meeting_start
    from postprocess import process_candidates
    segs = [dict(s, start=float(k), speaker="Nishit", avg_logprob=-0.2) for k, s in enumerate(SEGS)]
    segs.append({"id": "u0004", "text": "We decided to postpone the mobile release to March 15.",
                 "start": 9.0, "speaker": "Nishit", "avg_logprob": -0.2})
    raw = [{"type": "decision", "title": "Postpone the mobile release", "owner": "", "due_text": "",
            "event_time_text": "", "commitment": "committed", "segment_ids": ["u0003"],
            "quote": "I'll update the API docs by end of next week."}]
    out = process_candidates(raw, segs, parse_meeting_start("2026-12-06T10:00:00+05:30", "Asia/Kolkata"),
                             "Asia/Kolkata", [])
    assert len(out) == 1 and out[0]["evidence"][0]["segment_id"] == "u0004"
