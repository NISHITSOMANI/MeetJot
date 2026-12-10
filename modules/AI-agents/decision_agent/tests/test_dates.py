from dates import normalize_due, normalize_event, parse_meeting_start

TZ = "Asia/Kolkata"
START = parse_meeting_start("2026-12-06T10:00:00+05:30", TZ)  # a Sunday


def iso(text):
    return normalize_due(text, START, TZ)["iso"]


def test_weekday_deadline_is_all_day_1700():
    d = normalize_due("by Friday", START, TZ)
    assert d == {"text": "by Friday", "iso": "2026-12-11T17:00:00+05:30", "all_day": True}


def test_end_of_next_week():
    assert iso("by end of next week") == "2026-12-18T17:00:00+05:30"


def test_tomorrow_anchored_to_meeting_not_now():
    assert iso("tomorrow") == "2026-12-07T17:00:00+05:30"
    other = parse_meeting_start("2025-01-01T09:00:00+00:00", "UTC")
    assert normalize_due("tomorrow", other, "UTC")["iso"] == "2025-01-02T17:00:00+00:00"


def test_explicit_time_not_all_day():
    d = normalize_due("tomorrow at 10am", START, TZ)
    assert d["iso"] == "2026-12-07T10:00:00+05:30" and d["all_day"] is False


def test_month_day_prefers_future():
    assert iso("March 15") == "2027-03-15T17:00:00+05:30"
    assert iso("by the 15th") == "2026-12-15T17:00:00+05:30"


def test_numbers_are_not_dates():
    assert normalize_due("15 percent", START, TZ)["iso"] is None
    assert normalize_due("3", START, TZ)["iso"] is None


def test_past_reference_is_dropped():
    assert normalize_due("last Friday", START, TZ)["iso"] is None


def test_event_with_time_has_30_min_default():
    e = normalize_event("next Tuesday at 3 p.m.", START, TZ)
    assert e["start_iso"] == "2026-12-08T15:00:00+05:30"
    assert e["end_iso"] == "2026-12-08T15:30:00+05:30"
    assert e["duration_min"] == 30


def test_event_without_time_keeps_date_only():
    e = normalize_event("on Thursday", START, TZ)
    assert e["start_iso"] == "" and e["end_iso"] == "" and e["date"] == "2026-12-10"


def test_other_timezone_offset():
    start = parse_meeting_start("2026-07-01T09:00:00-04:00", "America/New_York")
    assert normalize_due("Friday", start, "America/New_York")["iso"] == "2026-07-03T17:00:00-04:00"
