"""Module entry point for running the offline licensing service."""
from __future__ import annotations

import sys
from pathlib import Path


def _ensure_package_on_path() -> None:
    if __package__:
        return

    current_dir = Path(__file__).resolve().parent
    sys.path.insert(0, str(current_dir.parent))


_ensure_package_on_path()

from license_service.app import main as _main  # noqa: E402


if __name__ == "__main__":
    _main()
