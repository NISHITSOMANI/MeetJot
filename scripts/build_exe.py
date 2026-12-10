#!/usr/bin/env python3
"""Bundle the Backend Service into a Windows executable.

This helper wraps PyInstaller with the flags required to freeze the
``app/license_service`` package, including its data directories and third-party
modules. Usage:

    python scripts/build_exe.py

Additional options are available via ``--help``.
"""
from __future__ import annotations

import argparse
import os
import shutil
import sys
import time
from pathlib import Path

try:
    from PyInstaller.__main__ import run as pyinstaller_run
except ModuleNotFoundError as exc:  # pragma: no cover - runtime dependency guard
    raise SystemExit(
        "PyInstaller is not installed. Run 'python -m pip install pyinstaller' "
        "before invoking this helper."
    ) from exc


def ensure_paths(*paths: Path) -> None:
    for path in paths:
        path.mkdir(parents=True, exist_ok=True)


def _is_windows_file_lock_error(exc: BaseException) -> bool:
    return getattr(exc, "winerror", None) == 32


def copy_with_retries(src: Path, dst: Path, attempts: int = 12, delay_seconds: float = 0.25) -> None:
    last_exc: BaseException | None = None
    for attempt in range(1, attempts + 1):
        try:
            shutil.copy2(src, dst)
            return
        except (PermissionError, OSError) as exc:
            last_exc = exc
            if not _is_windows_file_lock_error(exc) and attempt >= attempts:
                raise
            if attempt >= attempts:
                break
            time.sleep(delay_seconds * attempt)
    raise SystemExit(
        f"Failed to copy '{src}' to '{dst}'. The destination is in use by another process. "
        f"Close any running '{dst.name}' processes (or Explorer preview) and re-run, or pass --no-install."
    ) from last_exc


def rmtree_with_retries(path: Path, attempts: int = 12, delay_seconds: float = 0.25) -> None:
    last_exc: BaseException | None = None
    for attempt in range(1, attempts + 1):
        try:
            shutil.rmtree(path)
            return
        except (PermissionError, OSError) as exc:
            last_exc = exc
            if not _is_windows_file_lock_error(exc) and attempt >= attempts:
                raise
            if attempt >= attempts:
                break
            time.sleep(delay_seconds * attempt)
    raise SystemExit(
        f"Failed to remove '{path}'. The directory is in use by another process. "
        "Close any processes using it and re-run, or pass --no-install."
    ) from last_exc


def build(onefile: bool, clean: bool, target_name: str) -> tuple[Path, Path]:
    repo_root = Path(__file__).resolve().parents[1]
    service_root = repo_root / "app" / "license_service"
    entrypoint = service_root / "__main__.py"

    if not entrypoint.exists():
        raise FileNotFoundError(
            "Cannot locate license service entrypoint at " f"{entrypoint}"
        )

    artifacts_root = repo_root / "artifacts" / "pyinstaller"
    dist_dir = artifacts_root / "dist"
    build_dir = artifacts_root / "build"
    spec_dir = artifacts_root / "spec"
    ensure_paths(dist_dir, build_dir, spec_dir)

    keys_dir = service_root / "keys"
    data_dir = service_root / "data"
    database_dir = repo_root / "app" / "database"

    pyinstaller_args: list[str] = [
        str(entrypoint),
        f"--name={target_name}",
        "--noconfirm",
        f"--distpath={dist_dir}",
        f"--workpath={build_dir}",
        f"--specpath={spec_dir}",
        "--console",
    ]

    if clean:
        pyinstaller_args.append("--clean")

    if onefile:
        pyinstaller_args.append("--onefile")

    data_sep = os.pathsep

    if keys_dir.exists():
        pyinstaller_args.append(
            f"--add-data={keys_dir}{data_sep}license_service/keys"
        )

    if data_dir.exists():
        pyinstaller_args.append(
            f"--add-data={data_dir}{data_sep}license_service/data"
        )

    if database_dir.exists():
        pyinstaller_args.append(
            f"--add-data={database_dir}{data_sep}database"
        )

    # Conditionally collect jira_service if present
    jira_service_dir = repo_root / "app" / "jira_service"
    if jira_service_dir.exists():
        print(f"Found jira_service at {jira_service_dir}, including it...")
        pyinstaller_args.append("--collect-all=jira_service")
        # Ensure sibling imports work
        pyinstaller_args.append(f"--paths={repo_root / 'app'}")

    for module in ("license_service", "database", "fastapi", "starlette", "uvicorn", "pydantic", "cryptography", "soundcard", "soundfile", "sounddevice", "cffi", "numpy", "sqlalchemy"):
        pyinstaller_args.append(f"--collect-all={module}")

    pyinstaller_run(pyinstaller_args)

    if onefile:
        exe_path = dist_dir / f"{target_name}.exe"
        bundle_root = exe_path
    else:
        bundle_dir = dist_dir / target_name
        exe_path = bundle_dir / f"{target_name}.exe"
        bundle_root = bundle_dir

    return exe_path, bundle_root


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Freeze the backend service with PyInstaller.",
    )
    parser.add_argument(
        "--onefile",
        action="store_true",
        help="Emit a single-file executable instead of a directory bundle.",
    )
    parser.add_argument(
        "--clean",
        action="store_true",
        help="Remove previous PyInstaller cache before building.",
    )
    parser.add_argument(
        "--name",
        default="meetjot-backend-service",
        help="Name for the generated executable (default: %(default)s).",
    )
    parser.add_argument(
        "--no-install",
        dest="install",
        action="store_false",
        help="Skip copying the build output into app/backend/bin.",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> None:
    args = parse_args(argv)
    exe_path, bundle_root = build(onefile=args.onefile, clean=args.clean, target_name=args.name)
    print(f"PyInstaller build complete. Executable available at: {exe_path}")

    if args.install:
        repo_root = Path(__file__).resolve().parents[1]
        install_root = repo_root / "app" / "backend" / "bin"
        ensure_paths(install_root)

        if bundle_root.is_file():
            destination = install_root / exe_path.name
            copy_with_retries(bundle_root, destination)
        else:
            destination_dir = install_root / bundle_root.name
            if destination_dir.exists():
                rmtree_with_retries(destination_dir)
            shutil.copytree(bundle_root, destination_dir)
            destination = destination_dir / exe_path.name

        print(f"Copied build artifact into Electron bundle: {destination}")
    else:
        print("Skipping Electron bundle installation (--no-install provided).")


if __name__ == "__main__":
    main()
