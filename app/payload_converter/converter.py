"""
MeetJot payload converter (Stage 3).

Pure, deterministic mapping from decision_output.json (schema v2) to Jira and
Google Calendar payloads. It never parses dates out of free text and never
calls datetime.now(): every date comes from the typed item fields the decision
agent produced (anchored to the meeting start, ISO-8601 with offset).

CLI:
    converter.py convert_decision_output_file <decision_output.json> [--output <payloads.json>] [--project KEY]
    converter.py convert_stdin [--project KEY]          # decision_output JSON on stdin
    converter.py convert_decision_output '<json>' [KEY]   # legacy: JSON as an argument

With --output: writes the file, prints `RESULT {"success":true,"output":...}`.
Without --output (and in the stdin/legacy modes): prints the payloads JSON as a
single line on stdout. Errors: `RESULT {"success":false,"error":...}`, exit 1.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional

DEFAULT_PROJECT = "PROJ"
JIRA_LABELS = ["meetjot", "ai-generated"]
PRIORITIES = {"high": "High", "medium": "Medium", "low": "Low"}


def _mmss(seconds: Any) -> str:
    try:
        s = max(0, int(float(seconds)))
    except (TypeError, ValueError):
        s = 0
    h, rem = divmod(s, 3600)
    m, s = divmod(rem, 60)
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m:02d}:{s:02d}"


def _title(item: Dict[str, Any], fallback: str) -> str:
    t = (item.get("title") or item.get("text") or "").strip()
    return (t or fallback)[:250]


def build_description(item: Dict[str, Any], meeting: Dict[str, Any]) -> str:
    """Plain-text description: summary line, evidence quote(s) with speaker and
    mm:ss timestamp, owner/due info and the meeting name."""
    lines: List[str] = []
    if item.get("description"):
        lines.append(str(item["description"]).strip())
    evidence = item.get("evidence") or []
    if evidence:
        lines.append("")
        lines.append("From the meeting transcript:")
        for ev in evidence[:3]:
            quote = str(ev.get("quote") or "").strip()
            if quote:
                lines.append(f'[{_mmss(ev.get("start"))}] {ev.get("speaker") or "Unknown"}: "{quote}"')
    elif item.get("speaker"):
        lines.append(f"Mentioned by {item['speaker']} at {_mmss(item.get('timestamp'))}.")
    details = []
    if item.get("owner"):
        details.append(f"Owner: {item['owner']}")
    due = item.get("due") or {}
    if due.get("text"):
        details.append(f"Due: {due['text']}" + (f" ({due['iso'][:10]})" if due.get("iso") else ""))
    if details:
        lines.append("")
        lines.extend(details)
    name = (meeting.get("session_name") or "").strip() or "Untitled meeting"
    started = (meeting.get("started_at") or "")[:16].replace("T", " ")
    lines.append("")
    lines.append(f"Meeting: {name}" + (f" ({started})" if started else ""))
    conf = item.get("confidence")
    if conf:
        lines.append(f"Created by MeetJot (AI confidence: {conf}). Please review before acting.")
    return "\n".join(lines).strip()


def _priority(item: Dict[str, Any]) -> str:
    return PRIORITIES.get(str(item.get("priority") or "").lower(), "Medium")


def convert_to_jira_payload(item: Dict[str, Any], project_key: Optional[str] = None,
                            meeting: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    meeting = meeting or {}
    due = item.get("due") or {}
    iso = due.get("iso") or ""
    return {
        "meetjot_item_id": item.get("id", ""),
        "project": project_key or DEFAULT_PROJECT,
        "summary": _title(item, "Action item from meeting"),
        "description": build_description(item, meeting),
        "priority": _priority(item),
        "issueType": "Task",
        "dueDate": iso[:10] if iso else None,   # date part in the meeting's local tz
        "assigneeName": item.get("owner") or None,
        "labels": list(JIRA_LABELS),
        "confidence": item.get("confidence", "review"),
        "original_item": item,
    }


def convert_to_calendar_payload(item: Dict[str, Any], meeting: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    meeting = meeting or {}
    ev = item.get("event") or {}
    start = ev.get("start_iso") or ""
    end = ev.get("end_iso") or ""
    payload = {
        "meetjot_item_id": item.get("id", ""),
        "summary": _title(item, "Meeting follow-up"),
        "description": build_description(item, meeting),
        "start_time": start,
        "end_time": end if start else "",
        "all_day": False,
        "timezone": meeting.get("timezone") or "",
        "location": "",
        "attendees": [],
        "confidence": item.get("confidence", "review"),
        "original_item": item,
    }
    if not start:
        # No time-of-day was said: the UI must ask the user. Keep the date hint.
        payload["suggested_date"] = ev.get("date") or None
        payload["time_text"] = ev.get("text") or ""
    return payload


def convert_decision_output(decision_output: Dict[str, Any], default_project_key: Optional[str] = None) -> Dict[str, Any]:
    if not isinstance(decision_output, dict):
        raise ValueError("decision output must be a JSON object")
    meeting = decision_output.get("meeting") or {}
    jira_items, calendar_items = [], []
    for item in decision_output.get("extracted_items") or []:
        if not isinstance(item, dict):
            continue
        route = item.get("route")
        if route == "jira":
            jira_items.append(convert_to_jira_payload(item, default_project_key, meeting))
        elif route == "calendar" and item.get("type") == "event":
            # Deadline-only tasks never become calendar events.
            calendar_items.append(convert_to_calendar_payload(item, meeting))
    return {
        "jira_items": jira_items,
        "calendar_items": calendar_items,
        "summary": decision_output.get("meeting_summary") or {},
        "meeting": meeting,
    }


# Back-compat class facade (older callers used PayloadConverter.<method>)
class PayloadConverter:
    convert_to_jira_payload = staticmethod(convert_to_jira_payload)
    convert_to_calendar_payload = staticmethod(convert_to_calendar_payload)
    convert_decision_output = staticmethod(convert_decision_output)


def _emit_result(payload: Dict[str, Any]) -> None:
    sys.stdout.write("RESULT " + json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def _write_out(result: Dict[str, Any], output: Optional[str]) -> None:
    if output:
        out = Path(output).expanduser().resolve()
        out.parent.mkdir(parents=True, exist_ok=True)
        tmp = out.with_name(out.name + ".tmp")
        try:
            tmp.write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")
            tmp.replace(out)
        finally:
            if tmp.exists():
                tmp.unlink()
        _emit_result({"success": True, "output": str(out)})
    else:
        sys.stdout.write(json.dumps(result, ensure_ascii=False) + "\n")
        sys.stdout.flush()


def main(argv: Optional[List[str]] = None) -> int:
    for stream in (sys.stdout, sys.stdin):
        try:
            stream.reconfigure(encoding="utf-8")
        except Exception:
            pass
    ap = argparse.ArgumentParser(description="MeetJot payload converter")
    ap.add_argument("action", choices=["convert_decision_output_file", "convert_stdin", "convert_decision_output"])
    ap.add_argument("source", nargs="?", help="file path (file mode) or JSON string (legacy mode)")
    ap.add_argument("legacy_project", nargs="?", help=argparse.SUPPRESS)
    ap.add_argument("--output", default=None)
    ap.add_argument("--project", default=None)
    args = ap.parse_args(argv)
    project = args.project or args.legacy_project or None
    try:
        if args.action == "convert_decision_output_file":
            if not args.source:
                raise ValueError("missing decision_output.json path")
            data = json.loads(Path(args.source).read_text(encoding="utf-8-sig"))
        elif args.action == "convert_stdin":
            data = json.loads(sys.stdin.read())
        else:
            if not args.source:
                raise ValueError("missing decision output JSON")
            data = json.loads(args.source)
        _write_out(convert_decision_output(data, project), args.output)
        return 0
    except Exception as exc:
        sys.stderr.write(f"[converter] error: {exc}\n")
        _emit_result({"success": False, "error": str(exc)})
        return 1


if __name__ == "__main__":
    sys.exit(main())
