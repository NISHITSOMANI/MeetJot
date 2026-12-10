import json
import subprocess
import sys
from pathlib import Path

from converter import convert_decision_output

CONVERTER = Path(__file__).resolve().parents[4] / "app" / "payload_converter" / "converter.py"

DECISION = {
    "schema_version": 2,
    "meeting": {"job_id": "j1", "session_name": "Sprint planning", "started_at": "2026-12-06T10:00:00+05:30",
                "timezone": "Asia/Kolkata"},
    "extraction_method": "llm",
    "meeting_summary": {"overview": "x", "key_points": [], "decisions": [], "open_questions": []},
    "extracted_items": [
        {"id": "item-1", "type": "task", "title": "Fix 25 tickets", "text": "Fix 25 tickets",
         "description": "Requested by Nishit during the meeting.", "owner": "Priya",
         "due": {"text": "by Friday", "iso": "2026-12-11T17:00:00+05:30", "all_day": True},
         "event": None, "commitment": "requested", "priority": "High", "route": "jira",
         "confidence": "high", "confidence_score": 0.9,
         "evidence": [{"segment_id": "u0003", "quote": "Priya, can you fix 25 tickets by Friday?",
                       "speaker": "Nishit", "start": 72.4}], "speaker": "Nishit", "timestamp": 72.4},
        {"id": "item-2", "type": "event", "title": "Follow-up call", "text": "Follow-up call",
         "description": "Meeting proposed by Nishit.", "owner": None, "due": None,
         "event": {"text": "next Tuesday at 3pm", "start_iso": "2026-12-08T15:00:00+05:30",
                   "end_iso": "2026-12-08T15:30:00+05:30", "duration_min": 30, "date": "2026-12-08"},
         "commitment": "proposed", "priority": "Medium", "route": "calendar", "confidence": "review",
         "confidence_score": 0.7, "evidence": [], "speaker": "Nishit", "timestamp": 80},
        {"id": "item-3", "type": "task", "title": "Review 3 bugs", "text": "Review 3 bugs", "owner": None,
         "due": {"text": "by Friday", "iso": "2026-12-11T17:00:00+05:30", "all_day": True}, "event": None,
         "commitment": "proposed", "priority": "Medium", "route": "calendar", "confidence": "low",
         "confidence_score": 0.4, "evidence": [], "speaker": "Remote", "timestamp": 90},
        {"id": "item-4", "type": "event", "title": "Design review", "owner": None, "due": None,
         "event": {"text": "on Thursday", "start_iso": "", "end_iso": "", "duration_min": 30, "date": "2026-12-10"},
         "commitment": "proposed", "priority": "Medium", "route": "calendar", "confidence": "review",
         "confidence_score": 0.6, "evidence": [], "speaker": "Remote", "timestamp": 95},
        {"id": "item-5", "type": "decision", "title": "Ship in March", "route": "summary_only"},
    ],
}


def test_jira_mapping_uses_typed_fields():
    out = convert_decision_output(DECISION, "MJ")
    assert len(out["jira_items"]) == 1
    j = out["jira_items"][0]
    assert j["meetjot_item_id"] == "item-1" and j["project"] == "MJ"
    assert j["summary"] == "Fix 25 tickets" and j["dueDate"] == "2026-12-11"
    assert j["assigneeName"] == "Priya" and j["priority"] == "High" and j["issueType"] == "Task"
    assert j["labels"] == ["meetjot", "ai-generated"] and j["confidence"] == "high"
    assert "Priya, can you fix 25 tickets by Friday?" in j["description"]
    assert "[01:12] Nishit" in j["description"] and "Sprint planning" in j["description"]
    assert j["original_item"]["id"] == "item-1"


def test_calendar_mapping_and_deadline_tasks_never_calendar():
    out = convert_decision_output(DECISION)
    assert [c["meetjot_item_id"] for c in out["calendar_items"]] == ["item-2", "item-4"]
    c = out["calendar_items"][0]
    assert c["start_time"] == "2026-12-08T15:00:00+05:30" and c["end_time"] == "2026-12-08T15:30:00+05:30"
    assert c["all_day"] is False and c["timezone"] == "Asia/Kolkata"
    untimed = out["calendar_items"][1]
    assert untimed["start_time"] == "" and untimed["end_time"] == "" and untimed["suggested_date"] == "2026-12-10"
    assert out["summary"]["overview"] == "x" and out["meeting"]["job_id"] == "j1"


def test_deterministic():
    a = json.dumps(convert_decision_output(DECISION, "MJ"), sort_keys=True)
    b = json.dumps(convert_decision_output(DECISION, "MJ"), sort_keys=True)
    assert a == b


def test_cli_file_and_stdin(tmp_path):
    src = tmp_path / "decision_output.json"
    src.write_text(json.dumps(DECISION), encoding="utf-8")
    dst = tmp_path / "payloads.json"
    r = subprocess.run([sys.executable, str(CONVERTER), "convert_decision_output_file", str(src),
                        "--output", str(dst), "--project", "MJ"], capture_output=True, text=True,
                       cwd=str(tmp_path), encoding="utf-8")
    assert r.returncode == 0, r.stderr
    last = r.stdout.strip().splitlines()[-1]
    assert last.startswith("RESULT ") and json.loads(last[7:])["success"] is True
    assert json.loads(dst.read_text(encoding="utf-8"))["jira_items"][0]["project"] == "MJ"

    r = subprocess.run([sys.executable, str(CONVERTER), "convert_stdin", "--project", "MJ"],
                       input=json.dumps(DECISION), capture_output=True, text=True, encoding="utf-8")
    assert r.returncode == 0, r.stderr
    assert len(json.loads(r.stdout)["jira_items"]) == 1

    r = subprocess.run([sys.executable, str(CONVERTER), "convert_stdin"], input="not json",
                       capture_output=True, text=True, encoding="utf-8")
    assert r.returncode == 1 and json.loads(r.stdout.strip()[7:])["success"] is False
