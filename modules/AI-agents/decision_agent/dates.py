"""
Date/time normalisation for extracted items.

All relative expressions are anchored to the MEETING START (in the meeting's
timezone), never to datetime.now(). Output datetimes are ISO-8601 with offset.

    normalize_due("by Friday", start, "Asia/Kolkata")
        -> {"text": "by Friday", "iso": "2026-12-11T17:00:00+05:30", "all_day": True}
    normalize_event("next Tuesday at 3pm", start, "Asia/Kolkata")
        -> {"text": ..., "start_iso": "2026-12-08T15:00:00+05:30",
            "end_iso": "2026-12-08T15:30:00+05:30", "duration_min": 30, "date": "2026-12-08"}
"""

from __future__ import annotations

import re
from datetime import date, datetime, time, timedelta, tzinfo
from typing import Any, Dict, Optional, Tuple

try:
    from zoneinfo import ZoneInfo
except ImportError:  # pragma: no cover
    ZoneInfo = None  # type: ignore

DEADLINE_HOUR = 17          # "by Friday" => Friday 17:00 local, all_day
DEFAULT_EVENT_MINUTES = 30
MAX_FUTURE_DAYS = 2 * 365   # anything further out is almost certainly a mis-parse

_WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
_NUM_WORDS = {
    "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7,
    "eight": 8, "nine": 9, "ten": 10, "eleven": 11, "twelve": 12,
}

_LEADING = re.compile(
    r"^(?:(?:no later than|not later than|by the|by|before|until|till|til|due|on|at|for|"
    r"around|about|sometime|some time|from|starting|effective|as of|the)\s+)+",
    re.I,
)
_TIME_RE = re.compile(
    r"\b(?:\d{1,2}(?::\d{2})?\s*(?:am|pm)\b|\d{1,2}:\d{2}\b|noon\b|midday\b|midnight\b|"
    r"\d{1,2}\s*o'?clock\b|morning\b|afternoon\b|evening\b|tonight\b|lunch(?:time)?\b|eod\b|"
    r"end of (?:the )?day\b|close of business\b|cob\b)",
    re.I,
)
_PART_OF_DAY = {"morning": 9, "afternoon": 14, "evening": 18, "tonight": 20, "lunch": 12, "lunchtime": 12}


def get_tz(name: Optional[str]) -> tzinfo:
    """IANA zone by name; falls back to the OS local zone."""
    if name and ZoneInfo is not None:
        try:
            return ZoneInfo(name)
        except Exception:
            pass
    return datetime.now().astimezone().tzinfo  # OS zone (only used as tz, not as an anchor)


def parse_meeting_start(started_at: Optional[str], tz_name: Optional[str]) -> datetime:
    """Meeting start as an aware datetime in the meeting tz."""
    tz = get_tz(tz_name)
    if started_at:
        try:
            dt = datetime.fromisoformat(started_at.replace("Z", "+00:00"))
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=tz)
            return dt.astimezone(tz)
        except ValueError:
            pass
    # No start time known: the best anchor left is "now" in the meeting tz.
    return datetime.now(tz)


# --------------------------------------------------------------------------- #
# helpers
# --------------------------------------------------------------------------- #
def _clean(text: str) -> str:
    t = text.strip().strip(".,;:!?\"'").lower()
    t = re.sub(r"\b(a|p)\.\s?m\.?", r"\1m", t)            # 3 p.m. -> 3pm
    t = re.sub(r"\b(\d{1,2})\s+(am|pm)\b", r"\1\2", t)    # 3 pm -> 3pm
    t = re.sub(r"\s+", " ", t)
    # "at three pm" -> "at 3pm"
    t = re.sub(r"\b(" + "|".join(_NUM_WORDS) + r")\s*(am|pm|o'?clock)\b",
               lambda m: f"{_NUM_WORDS[m.group(1)]}{m.group(2) if m.group(2) in ('am', 'pm') else ' oclock'}", t)
    t = _LEADING.sub("", t).strip()
    return t


def _has_time(text: str) -> bool:
    return bool(_TIME_RE.search(text))


def _week_monday(base: datetime, weeks_ahead: int) -> date:
    """Monday of 'this' (0) / 'next' (1) work week. On a weekend, 'this week'
    means the coming work week."""
    d = base.date()
    monday = d - timedelta(days=d.weekday())
    if d.weekday() >= 5:
        monday += timedelta(days=7)
    return monday + timedelta(weeks=weeks_ahead)


def _special(text: str, base: datetime) -> Optional[Tuple[date, Optional[time]]]:
    """Phrases dateparser gets wrong or does not know."""
    t = text
    if re.search(r"\b(eod|end of (the )?day|close of business|cob)\b", t):
        d = base.date() + (timedelta(days=1) if "tomorrow" in t else timedelta())
        return d, time(DEADLINE_HOUR)
    m = re.search(r"\b(?:end of |the end of )?(this|next|the) week\b", t)
    if m and ("end" in t or t.strip() in ("this week", "next week", "the week")):
        weeks = 1 if m.group(1) == "next" else 0
        return _week_monday(base, weeks) + timedelta(days=4), None
    if re.search(r"\b(?:end of |the end of )(this |the )?month\b", t):
        first_next = (base.replace(day=1) + timedelta(days=32)).replace(day=1)
        return (first_next - timedelta(days=1)).date(), None
    if re.search(r"\b(?:end of |the end of )next month\b", t):
        first_next = (base.replace(day=1) + timedelta(days=32)).replace(day=1)
        first_after = (first_next + timedelta(days=32)).replace(day=1)
        return (first_after - timedelta(days=1)).date(), None
    m = re.search(r"\bnext (" + "|".join(_WEEKDAYS) + r")\b", t)
    if m:
        # "next Tuesday" = the first Tuesday after the meeting day.
        target = _WEEKDAYS.index(m.group(1))
        delta = (target - base.weekday()) % 7 or 7
        return base.date() + timedelta(days=delta), _time_of(t)
    return None


def _time_of(text: str) -> Optional[time]:
    m = re.search(r"\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b", text)
    if m:
        h, mi = int(m.group(1)) % 12, int(m.group(2) or 0)
        if m.group(3) == "pm":
            h += 12
        return time(h, mi) if h < 24 and mi < 60 else None
    m = re.search(r"\b(\d{1,2}):(\d{2})\b", text)
    if m and int(m.group(1)) < 24 and int(m.group(2)) < 60:
        h = int(m.group(1))
        if 1 <= h <= 7:  # "at 3:00" in a meeting context means the afternoon
            h += 12
        return time(h, int(m.group(2)))
    m = re.search(r"\b(\d{1,2}) ?o'?clock\b", text)
    if m and 1 <= int(m.group(1)) <= 12:
        h = int(m.group(1))
        return time(h + 12 if h <= 7 else h)
    if re.search(r"\b(noon|midday)\b", text):
        return time(12)
    if "midnight" in text:
        return time(0)
    for word, hour in _PART_OF_DAY.items():
        if re.search(rf"\b{word}\b", text):
            return time(hour)
    return None


def _dateparser_parse(text: str, base: datetime, tz_name: str) -> Optional[datetime]:
    try:
        import dateparser
    except ImportError:  # pragma: no cover
        return None
    settings = {
        "RELATIVE_BASE": base.replace(tzinfo=None),
        "PREFER_DATES_FROM": "future",
        "TIMEZONE": tz_name,
        "RETURN_AS_TIMEZONE_AWARE": True,
        "PREFER_DAY_OF_MONTH": "first",
    }
    try:
        dt = dateparser.parse(text, languages=["en"], settings=settings)
        if dt is None:
            from dateparser.search import search_dates
            found = search_dates(text, languages=["en"], settings=settings)
            if found:
                # ignore bare numbers ("15") that search_dates likes to pick up
                found = [f for f in found if not re.fullmatch(r"\d+", f[0].strip())]
                dt = found[0][1] if found else None
    except Exception:
        return None
    return dt


def resolve(text: str, base: datetime, tz_name: Optional[str]) -> Optional[Tuple[datetime, bool]]:
    """Resolve surface text -> (aware datetime, has_time). None if not a date."""
    if not text or not text.strip():
        return None
    tz = get_tz(tz_name)
    base = base.astimezone(tz)
    t = _clean(text)
    if not t:
        return None
    tz_key = getattr(tz, "key", None) or str(tz)

    special = _special(t, base)
    if special is not None:
        d, tm = special
        has_time = tm is not None
        dt = datetime.combine(d, tm or time(DEADLINE_HOUR), tzinfo=tz)
    else:
        if re.fullmatch(r"[\d\s.,%]+", t):  # bare numbers are not dates
            return None
        parsed = _dateparser_parse(t, base, tz_key)
        if parsed is None:
            return None
        parsed = parsed.astimezone(tz) if parsed.tzinfo else parsed.replace(tzinfo=tz)
        has_time = _has_time(t)
        tm = _time_of(t) if has_time else None
        if has_time and tm is not None:
            dt = datetime.combine(parsed.date(), tm, tzinfo=tz)
            # "3pm" with no day: today if still ahead of the meeting start, else tomorrow
            remainder = re.sub(r"\b(at|oclock|o'clock|in the)\b", "", _TIME_RE.sub("", t)).strip(" ,")
            if not remainder:
                dt = datetime.combine(base.date(), tm, tzinfo=tz)
                if dt <= base:
                    dt += timedelta(days=1)
        else:
            dt = datetime.combine(parsed.date(), time(DEADLINE_HOUR), tzinfo=tz)
            has_time = False

    # sanity: past (before meeting day) or absurdly far future => unusable
    if dt.date() < base.date() or dt - base > timedelta(days=MAX_FUTURE_DAYS):
        return None
    return dt, has_time


def normalize_due(text: Optional[str], base: datetime, tz_name: Optional[str]) -> Optional[Dict[str, Any]]:
    if not text or not str(text).strip():
        return None
    text = str(text).strip()
    r = resolve(text, base, tz_name)
    if r is None:
        return {"text": text, "iso": None, "all_day": True}
    dt, has_time = r
    if not has_time:
        dt = dt.replace(hour=DEADLINE_HOUR, minute=0, second=0, microsecond=0)
    return {"text": text, "iso": dt.isoformat(), "all_day": not has_time}


def normalize_event(text: Optional[str], base: datetime, tz_name: Optional[str],
                    duration_min: Optional[int] = None) -> Optional[Dict[str, Any]]:
    """Event times. No time-of-day => start/end are "" (the UI asks the user) but
    the resolved date is kept in "date"."""
    if not text or not str(text).strip():
        return None
    text = str(text).strip()
    dur = int(duration_min) if duration_min and 5 <= int(duration_min) <= 480 else DEFAULT_EVENT_MINUTES
    r = resolve(text, base, tz_name)
    if r is None:
        return {"text": text, "start_iso": "", "end_iso": "", "duration_min": dur, "date": None}
    dt, has_time = r
    if not has_time:
        return {"text": text, "start_iso": "", "end_iso": "", "duration_min": dur, "date": dt.date().isoformat()}
    return {
        "text": text,
        "start_iso": dt.isoformat(),
        "end_iso": (dt + timedelta(minutes=dur)).isoformat(),
        "duration_min": dur,
        "date": dt.date().isoformat(),
    }
