"""Decision agent configuration (overridable via environment variables)."""

import os


class Config:
    OLLAMA_URL = os.environ.get("MEETJOT_OLLAMA_URL", "http://127.0.0.1:11434")
    OLLAMA_MODEL = os.environ.get("MEETJOT_OLLAMA_MODEL", "qwen2.5:3b-instruct")
    LLM_TIMEOUT_S = float(os.environ.get("MEETJOT_LLM_TIMEOUT_S", "180"))
    LOG_LEVEL = os.environ.get("MEETJOT_LOG_LEVEL", "INFO")
