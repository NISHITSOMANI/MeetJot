import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
AGENT_DIR = HERE.parent
REPO = AGENT_DIR.parent.parent.parent
for p in (str(AGENT_DIR), str(REPO / "app" / "payload_converter")):
    if p not in sys.path:
        sys.path.insert(0, p)
