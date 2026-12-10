"""Shared constants and JSON schemas for the decision agent (output schema v2)."""

SCHEMA_VERSION = 2

ITEM_TYPES = ("task", "event", "decision", "open_question")
COMMITMENTS = ("committed", "requested", "proposed", "hypothetical", "negated")
KEPT_COMMITMENTS = ("committed", "requested", "proposed")
PRIORITIES = ("High", "Medium", "Low")
ROUTES = ("jira", "calendar", "summary_only")

# JSON schema handed to Ollama as `format` for the extraction call.
# Strings use "" for "none" (more reliable than nullable types with small models).
EXTRACTION_SCHEMA = {
    "type": "object",
    "properties": {
        "items": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "type": {"type": "string", "enum": list(ITEM_TYPES)},
                    "title": {"type": "string"},
                    "owner": {"type": "string"},
                    "due_text": {"type": "string"},
                    "event_time_text": {"type": "string"},
                    "commitment": {"type": "string", "enum": list(COMMITMENTS)},
                    "segment_ids": {"type": "array", "items": {"type": "string"}},
                    "quote": {"type": "string"},
                },
                "required": ["type", "title", "owner", "due_text", "event_time_text",
                             "commitment", "segment_ids", "quote"],
            },
        }
    },
    "required": ["items"],
}

SUMMARY_SCHEMA = {
    "type": "object",
    "properties": {
        "overview": {"type": "string"},
        "key_points": {"type": "array", "items": {"type": "string"}},
        "decisions": {"type": "array", "items": {"type": "string"}},
        "open_questions": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["overview", "key_points", "decisions", "open_questions"],
}
