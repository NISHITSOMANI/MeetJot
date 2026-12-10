#!/usr/bin/env python3
"""
MeetJot decision agent CLI (Stage 2).

    run_decision_agent.py --input <transcript.json> --output <decision_output.json>
                          [--model qwen2.5:3b-instruct] [--ollama-url http://127.0.0.1:11434]
                          [--no-llm]

stdout: PROGRESS {json} lines, then RESULT {json}. Logs go to stderr.
Exit code 0 on success, 1 on failure. Independent of the cwd.
"""

from __future__ import annotations

import argparse
import json
import logging
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from config import Config  # noqa: E402


def _emit(prefix: str, payload) -> None:
    sys.stdout.write(f"{prefix} {json.dumps(payload, ensure_ascii=False)}\n")
    sys.stdout.flush()


def main(argv=None) -> int:
    logging.basicConfig(level=getattr(logging, Config.LOG_LEVEL, logging.INFO), stream=sys.stderr,
                        format="%(asctime)s [decision] %(levelname)s %(name)s: %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    ap = argparse.ArgumentParser(description="MeetJot decision agent")
    ap.add_argument("--input", required=True, help="transcript.json (schema v2)")
    ap.add_argument("--output", required=True, help="decision_output.json to write")
    ap.add_argument("--model", default=Config.OLLAMA_MODEL)
    ap.add_argument("--ollama-url", default=Config.OLLAMA_URL)
    ap.add_argument("--no-llm", action="store_true", help="use the rule-based extractor only")
    ap.add_argument("--timeout", type=float, default=Config.LLM_TIMEOUT_S, help="per LLM call timeout (s)")
    args = ap.parse_args(argv)

    def progress(pct: float, message: str) -> None:
        _emit("PROGRESS", {"stage": "extraction", "pct": int(max(0, min(100, pct))), "message": message})

    try:
        from decision_agent import DecisionAgent

        inp = Path(args.input).expanduser().resolve()
        out = Path(args.output).expanduser().resolve()
        progress(1, "Loading transcript")
        agent = DecisionAgent(model=args.model, ollama_url=args.ollama_url,
                              use_llm=not args.no_llm, timeout=args.timeout)
        result = agent.process_file(inp, out, on_progress=progress)
        logging.getLogger("decision").info(
            "%d items via %s in %.1fs (%d LLM calls)", len(result["extracted_items"]),
            result["extraction_method"], result["processing"]["seconds"], result["processing"]["llm_calls"])
        progress(100, f"Found {len(result['extracted_items'])} items")
        _emit("RESULT", {"success": True, "output": str(out)})
        return 0
    except Exception as exc:
        logging.getLogger("decision").exception("Decision agent failed")
        _emit("RESULT", {"success": False, "error": str(exc)})
        return 1


if __name__ == "__main__":
    sys.exit(main())
