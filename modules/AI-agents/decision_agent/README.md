# MeetJot Decision Agent (Stage 2)

Turns a speaker-attributed transcript (`transcript.json`, schema v2, written by
`listener_agent/listner_agent.py`) into typed, grounded and routed items
(`decision_output.json`, schema v2) that the payload converter maps to Jira and
Google Calendar payloads. The shared pipeline contract (CLI args, PROGRESS/RESULT
protocol, JSON schemas) is the source of truth; this file only explains the internals.

```
run_decision_agent.py --input <transcript.json> --output <decision_output.json>
                      [--model qwen2.5:3b-instruct] [--ollama-url http://127.0.0.1:11434]
                      [--no-llm] [--timeout 180]
```

stdout carries `PROGRESS {...}` lines and a final `RESULT {...}` line; logs go to
stderr; exit code 0 on success. The script does not depend on the current directory.

## Pipeline

1. **Load** `transcript.json` (v2; legacy v1 files with `segments`/`full_transcript` are accepted).
   Meeting start and IANA timezone come from `transcript.meeting`.
2. **Extract candidates**
   * **LLM (default)** - `llm_extractor.py` calls Ollama `POST /api/chat` with
     `format=<JSON schema>` (`schema.EXTRACTION_SCHEMA`), `temperature 0.1`,
     `stream:false`, `keep_alive:"10m"`, `num_ctx 8192`. Segments are sent as numbered
     lines `[u0003 | Nishit | 00:12] text` in windows of ~3500 tokens (4 chars/token)
     with a 2-segment overlap. The prompt defines the item types and includes a
     few-shot example that shows what must NOT be extracted (greetings with "today",
     statistics, information questions, negated and hypothetical statements).
   * **Rules (fallback)** - `extractors/` (word-bounded regexes with named groups),
     used only when `GET /api/tags` shows the server is unreachable or the model is not
     pulled, when a call fails/times out, or with `--no-llm`. Output is then marked
     `extraction_method: "rule_based_fallback"`.
3. **Post-process** (`postprocess.py`, shared by both paths)
   * drop `commitment` = `hypothetical` / `negated`, plus a linguistic safety net
     (`extractors/filters.py`: negation, hedges, non-request questions) and vague
     tasks ("I'll take a look");
   * **grounding** (`grounding.py`): the quote must fuzzy-match (difflib partial
     ratio >= 0.6) the cited segment(s) (neighbours tolerated, wrong ids repaired),
     and the title must be supported by the cited text;
   * owner resolution ("I"/"I'll" -> that segment's speaker);
   * **dates** (`dates.py`): dateparser with `RELATIVE_BASE` = meeting start in the
     meeting timezone, `PREFER_DATES_FROM=future`, timezone-aware output; deadlines
     without a time ("by Friday") become all-day at 17:00 local; events default to
     30 minutes; events without a time keep only `event.date` (start/end empty so the
     UI asks). Never anchored to `datetime.now()`;
   * dedup (normalised title similarity, same type and compatible owner);
   * deterministic **routing**: task with an owner or a work verb -> `jira`;
     event with a date/time -> `calendar`; decision / open question / undated
     event -> `summary_only`;
   * **confidence**: grounding score, commitment, owner/date presence and the mean
     ASR `avg_logprob` of the cited segments -> `high` (>= 0.75), `review` (>= 0.5), `low`.
4. **Summary** - one more Ollama call (`schema.SUMMARY_SCHEMA`: overview, key_points,
   decisions, open_questions); on failure (or in fallback mode) a summary is built
   from the extracted items.

## Files

| file | purpose |
|---|---|
| `run_decision_agent.py` | CLI (protocol, args) |
| `decision_agent.py` | `DecisionAgent`, transcript loading, LLM/fallback orchestration |
| `llm_extractor.py` | Ollama client, prompts, windowing, summary call |
| `postprocess.py` | filtering, grounding, owners, dates, dedup, routing, confidence |
| `grounding.py` | difflib partial ratio + title support |
| `dates.py` | relative date/time normalisation anchored to the meeting start |
| `schema.py` | enums and the JSON schemas sent to Ollama |
| `extractors/` | rule-based fallback (assignment, task, decision, event, date phrase, filters) |
| `config.py` | defaults, overridable by env (`MEETJOT_OLLAMA_URL`, `MEETJOT_OLLAMA_MODEL`, `MEETJOT_LLM_TIMEOUT_S`, `MEETJOT_LOG_LEVEL`) |
| `tests/` | pytest suite (Ollama is mocked with `httpx.MockTransport`) |

## Tests

```
D:\MeetJot\.venv\Scripts\python.exe -m pytest modules/AI-agents/decision_agent -q
```

Dependencies: `httpx`, `dateparser`, `tzdata` (see `requirements.txt`). spaCy, torch
and transformers are not used.
