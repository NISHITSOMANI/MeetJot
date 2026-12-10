from dates import parse_meeting_start
from extractors import extract_candidates
from extractors.deadline_extractor import find_date_phrase
from extractors.filters import is_hypothetical, is_negated, is_non_request_question
from postprocess import process_candidates, route

TZ = "Asia/Kolkata"
START = parse_meeting_start("2026-12-06T10:00:00+05:30", TZ)


def segs(*pairs):
    return [{"id": f"u{k:04d}", "start": float(k * 5), "end": float(k * 5 + 4), "speaker": spk,
             "text": text, "avg_logprob": -0.2} for k, (spk, text) in enumerate(pairs, 1)]


def run(*pairs):
    s = segs(*pairs)
    return process_candidates(extract_candidates(s), s, START, TZ, [])


def test_filters():
    assert is_negated("I don't think we need to rewrite the auth service.")
    assert not is_negated("Don't forget to send the deck by Friday.")
    assert is_hypothetical("Maybe we could look at caching someday.")
    assert is_non_request_question("What about the login problems?")
    assert not is_non_request_question("Priya, can you fix the reset flow?")


def test_date_phrase_needs_date_words():
    assert find_date_phrase("Revenue grew by 15 percent last quarter.") is None
    assert find_date_phrase("Please review 3 bugs.") is None
    assert find_date_phrase("Fix 25 tickets today")[0] == "today"
    assert find_date_phrase("fix the flow by Friday?")[0] == "by Friday"
    assert find_date_phrase("call next Tuesday at 3 p.m. to review")[0] == "next Tuesday at 3 p.m."


def test_request_with_owner_and_deadline():
    items = run(("Nishit", "Priya, can you fix the password reset flow by Friday?"))
    assert len(items) == 1
    it = items[0]
    assert it["type"] == "task" and it["owner"] == "Priya" and it["route"] == "jira"
    assert it["title"] == "Fix the password reset flow"
    assert it["due"]["iso"] == "2026-12-11T17:00:00+05:30" and it["due"]["all_day"] is True


def test_self_commitment_owned_by_speaker():
    it = run(("Nishit", "I'll handle the vendor contract by tomorrow."))[0]
    assert it["owner"] == "Nishit" and it["commitment"] == "committed"
    assert it["due"]["iso"].startswith("2026-12-07")


def test_responsible_for_not_swapped():
    it = run(("Remote", "Alex is responsible for the database migration."))[0]
    assert it["owner"] == "Alex"
    assert "database migration" in it["title"].lower()


def test_noise_is_rejected():
    items = run(
        ("Nishit", "Good morning everyone. How is everyone doing today?"),
        ("Remote", "The weather is lovely today."),
        ("Nishit", "Revenue grew by 15 percent last quarter."),
        ("Remote", "I don't think we need to rewrite the auth service."),
        ("Remote", "Maybe we could look at caching someday, but not now."),
        ("Remote", "What about the login problems customers reported?"),
        ("Remote", "Sure, no problem. I will take a look."),
    )
    assert items == []


def test_decision_and_event():
    items = run(("Nishit", "We decided to postpone the mobile release to March 15."),
                ("Nishit", "Let's have a follow-up call next Tuesday at 3pm to review progress."))
    kinds = {i["type"]: i for i in items}
    assert kinds["decision"]["route"] == "summary_only"
    ev = kinds["event"]
    assert ev["route"] == "calendar"
    assert ev["event"]["start_iso"] == "2026-12-08T15:00:00+05:30"
    assert ev["event"]["end_iso"] == "2026-12-08T15:30:00+05:30"


def test_routing_rules():
    assert route({"type": "task", "title": "Fix the bug", "owner": None}) == "jira"
    assert route({"type": "task", "title": "Something vague", "owner": "Priya"}) == "jira"
    assert route({"type": "task", "title": "Something vague", "owner": None}) == "summary_only"
    assert route({"type": "event", "title": "Sync", "event": {"start_iso": "", "date": None}}) == "summary_only"
    assert route({"type": "event", "title": "Sync", "event": {"start_iso": "x", "date": "y"}}) == "calendar"
    assert route({"type": "decision", "title": "Ship it"}) == "summary_only"
    assert route({"type": "open_question", "title": "Who owns it?"}) == "summary_only"


def test_llm_decision_that_is_a_request_becomes_task():
    s = segs(("Nishit", "Priya, can you fix the password reset flow by Friday?"))
    raw = [{"type": "decision", "title": "Fix the password reset flow", "owner": "", "due_text": "by Friday",
            "event_time_text": "", "commitment": "requested", "segment_ids": ["u0001"],
            "quote": "Priya, can you fix the password reset flow by Friday?"}]
    it = process_candidates(raw, s, START, TZ, [])[0]
    assert it["type"] == "task" and it["route"] == "jira" and it["due"]["iso"].startswith("2026-12-11")
    assert it["owner"] == "Priya"


def test_reconcile_summary_removes_tasks_from_decisions():
    from postprocess import reconcile_summary
    items = [{"type": "task", "title": "Fix the password reset flow"},
             {"type": "decision", "title": "Postpone the mobile release"}]
    out = reconcile_summary({"decisions": ["Fix the password reset flow by Friday",
                                           "Decide to postpone the mobile release to March 15th",
                                           "Keep the current vendor"], "open_questions": []}, items)
    assert out["decisions"] == ["Postpone the mobile release", "Keep the current vendor"]
