import json

import httpx

from decision_agent import DecisionAgent
from llm_extractor import OllamaClient, make_windows

TRANSCRIPT = {
    "meeting": {"job_id": "j1", "session_name": "Sync", "started_at": "2026-12-06T10:00:00+05:30",
                "timezone": "Asia/Kolkata", "user_name": "Nishit"},
    "segments": [
        {"id": "u0001", "start": 1.0, "end": 4.0, "speaker": "Nishit", "text": "How is everyone doing today?", "avg_logprob": -0.2},
        {"id": "u0002", "start": 5.0, "end": 9.0, "speaker": "Nishit", "text": "Priya, can you fix the password reset flow by Friday?", "avg_logprob": -0.2},
        {"id": "u0003", "start": 10.0, "end": 14.0, "speaker": "Nishit", "text": "I'll update the API docs by end of next week.", "avg_logprob": -0.3},
        {"id": "u0004", "start": 15.0, "end": 19.0, "speaker": "Remote", "text": "I don't think we need to rewrite the auth service.", "avg_logprob": -0.3},
    ],
}


def _item(title, owner, due, commitment, ids, quote, typ="task", priority="Medium"):
    return {"type": typ, "title": title, "owner": owner, "due_text": due, "event_time_text": "",
            "event_duration_min": 0, "commitment": commitment, "priority": priority,
            "segment_ids": ids, "quote": quote}


LLM_ITEMS = {"items": [
    _item("Fix the password reset flow", "Priya", "by Friday", "requested", ["u0002"],
          "Priya, can you fix the password reset flow by Friday?"),
    _item("Update the API docs", "I", "by end of next week", "committed", ["u0003"],
          "I'll update the API docs by end of next week"),
    # labelled negated by the model -> dropped
    _item("Rewrite the auth service", "", "", "negated", ["u0004"],
          "I don't think we need to rewrite the auth service."),
    # mislabelled by the model -> dropped by the linguistic safety net
    _item("Rewrite the auth service", "", "", "proposed", ["u0004"],
          "I don't think we need to rewrite the auth service"),
    # hallucinated quote -> dropped by grounding
    _item("Migrate billing to Stripe", "Priya", "", "requested", ["u0002"],
          "Priya will migrate billing to Stripe next quarter", priority="High"),
    # duplicate of the first item -> merged
    _item("Fix password reset flow", "Priya", "", "requested", ["u0002"],
          "can you fix the password reset flow"),
]}
SUMMARY = {"overview": "Short sync.", "key_points": ["Reset flow bug"], "decisions": [], "open_questions": []}


def make_transport(tags_models=("qwen2.5:3b-instruct",), fail_chat=False):
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/tags":
            return httpx.Response(200, json={"models": [{"name": m, "model": m} for m in tags_models]})
        if request.url.path == "/api/generate":  # model preload
            body = json.loads(request.content)
            assert "prompt" not in body and body["model"] == "qwen2.5:3b-instruct"
            return httpx.Response(200, json={"model": body["model"], "done": True})
        if request.url.path == "/api/chat":
            body = json.loads(request.content)
            calls.append(body)
            if fail_chat:
                return httpx.Response(500, json={"error": "boom"})
            assert body["stream"] is False and body["options"]["temperature"] <= 0.2
            assert isinstance(body["format"], dict)
            is_summary = "overview" in body["format"]["properties"]
            content = SUMMARY if is_summary else LLM_ITEMS
            return httpx.Response(200, json={"message": {"role": "assistant", "content": json.dumps(content)}})
        return httpx.Response(404)

    return httpx.MockTransport(handler), calls


def agent_with(transport):
    client = OllamaClient("http://ollama.test", "qwen2.5:3b-instruct", transport=transport)
    return DecisionAgent(client=client)


def test_llm_path_grounds_filters_and_routes():
    transport, calls = make_transport()
    out = agent_with(transport).process(TRANSCRIPT)
    assert out["schema_version"] == 2 and out["extraction_method"] == "llm"
    items = out["extracted_items"]
    assert [i["title"] for i in items] == ["Fix the password reset flow", "Update the API docs"]
    fix, docs = items
    assert fix["id"] == "item-1" and fix["owner"] == "Priya" and fix["route"] == "jira"
    assert fix["text"] == fix["title"]
    assert fix["due"] == {"text": "by Friday", "iso": "2026-12-11T17:00:00+05:30", "all_day": True}
    assert fix["evidence"][0]["segment_id"] == "u0002" and fix["evidence"][0]["speaker"] == "Nishit"
    assert docs["owner"] == "Nishit"  # "I" resolved to the segment speaker
    assert docs["due"]["iso"] == "2026-12-18T17:00:00+05:30"
    assert fix["confidence"] in ("high", "review", "low") and 0 <= fix["confidence_score"] <= 1
    assert out["meeting_summary"]["overview"] == "Short sync."
    assert out["meeting_summary"]["by_route"] == {"jira": 2, "calendar": 0, "summary_only": 0}
    assert out["processing"]["llm_calls"] == 2 and len(calls) == 2


def test_missing_model_falls_back_to_rules():
    transport, calls = make_transport(tags_models=("llama3:8b",))
    out = agent_with(transport).process(TRANSCRIPT)
    assert out["extraction_method"] == "rule_based_fallback" and not calls
    titles = {i["title"] for i in out["extracted_items"]}
    assert "Fix the password reset flow" in titles and "Update the API docs" in titles
    assert not any("auth service" in t.lower() for t in titles)


def test_chat_failure_falls_back_to_rules():
    transport, _ = make_transport(fail_chat=True)
    out = agent_with(transport).process(TRANSCRIPT)
    assert out["extraction_method"] == "rule_based_fallback"
    assert any("fallback" in w for w in out["warnings"])


def test_unreachable_server_falls_back():
    def handler(request):
        raise httpx.ConnectError("refused")
    out = agent_with(httpx.MockTransport(handler)).process(TRANSCRIPT)
    assert out["extraction_method"] == "rule_based_fallback"


def test_empty_transcript():
    out = DecisionAgent(use_llm=False).process({"meeting": TRANSCRIPT["meeting"], "segments": []})
    assert out["extracted_items"] == [] and out["meeting_summary"]["total_items"] == 0


def test_windows_overlap_and_cover_everything():
    segs = [{"id": f"u{k:04d}", "start": k, "speaker": "A", "text": "word " * 200} for k in range(60)]
    wins = make_windows(segs, window_tokens=1000, overlap=2)
    assert len(wins) > 1
    assert {s["id"] for w in wins for s in w} == {s["id"] for s in segs}
    assert wins[0][-1]["id"] in {s["id"] for s in wins[1]}
