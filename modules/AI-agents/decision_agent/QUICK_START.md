# Decision Agent - Quick Start

1. Install Python deps into the project venv (already present in `D:\MeetJot\.venv`):

   ```
   D:\MeetJot\.venv\Scripts\python.exe -m pip install -r modules/AI-agents/decision_agent/requirements.txt
   ```

2. Install [Ollama](https://ollama.com) and pull the model (about 1.9 GB):

   ```
   ollama pull qwen2.5:3b-instruct
   ```

   Without Ollama the agent still works, using the rule-based fallback
   (`extraction_method: "rule_based_fallback"`).

3. Run it on a transcript (from any directory):

   ```
   set PYTHONIOENCODING=utf-8
   D:\MeetJot\.venv\Scripts\python.exe D:\MeetJot\modules\AI-agents\decision_agent\run_decision_agent.py ^
       --input C:\path\to\transcript.json --output C:\path\to\decision_output.json
   ```

   Add `--no-llm` to force the rule-based extractor.

4. Convert to Jira/Calendar payloads:

   ```
   D:\MeetJot\.venv\Scripts\python.exe D:\MeetJot\app\payload_converter\converter.py ^
       convert_decision_output_file C:\path\to\decision_output.json --output C:\path\to\payloads.json --project PROJ
   ```

5. Tests:

   ```
   D:\MeetJot\.venv\Scripts\python.exe -m pytest modules/AI-agents/decision_agent -q
   ```

See `README.md` for how extraction, grounding, date handling and routing work.
