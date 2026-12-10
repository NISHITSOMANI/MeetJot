"""
MeetJot License Verification & Diagnostic Tool
================================================
Read-only: evaluates the stored license exactly like the local license service
(GET /license/status) without modifying onboarding.json or last_run.dat.
Only hashes are printed, never raw hardware identifiers.

Usage:
    python scripts/verify_license.py              # diagnostic report
    python scripts/verify_license.py --file PATH  # check another license/onboarding file
    python scripts/verify_license.py --payload    # also print the canonical signed payload
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]


def main() -> int:
    parser = argparse.ArgumentParser(description="MeetJot license diagnostic (read-only)")
    parser.add_argument("--file", help="License/onboarding JSON file (default: %%APPDATA%%\\meet-jot\\onboarding.json)")
    parser.add_argument("--payload", action="store_true", help="Print the canonical signed payload")
    args = parser.parse_args()

    if args.file:
        os.environ["MEETJOT_LICENSE_FILE"] = str(Path(args.file).resolve())
    os.environ.setdefault("MEETJOT_SERVICE_TOKEN", "diagnostic-not-serving")
    sys.path.insert(0, str(REPO_ROOT / "app"))

    from license_service import config, storage  # noqa: E402
    from license_service.app import LicenseContext  # noqa: E402
    from license_service.crypto_utils import signed_payload  # noqa: E402
    from license_service.hardware import COMPONENT_WEIGHTS, collect_component_alternates, is_known_component  # noqa: E402

    print(f"License file : {config.LICENSE_FILE}")
    data = storage.load_license()
    if data is None:
        print("File missing or unreadable -> not_activated")
        return 1

    ctx = LicenseContext()
    print(f"Local fingerprint hash: {ctx.hash[:16]}...")
    alternates = collect_component_alternates()
    stored = ((data.get("fingerprint") or {}).get("components") or {}) if isinstance(data.get("fingerprint"), dict) else {}
    for key, weight in COMPONENT_WEIGHTS.items():
        ref = stored.get(key)
        state = "-" if not stored else ("unknown(ignored)" if not is_known_component(ref) else ("MATCH" if ref in alternates.get(key, set()) else "DIFFER"))
        print(f"  {key:14s} w={weight:2d} local={ctx.components[key][:10]}... stored_vs_local={state}")

    if args.payload and data.get("signature"):
        print("Canonical signed payload:")
        print(json.dumps(signed_payload(data), separators=(",", ":"), sort_keys=True))

    status = ctx.status_for(data, persist_clock=False)
    result = status.model_dump(mode="json")
    result.pop("fingerprint_hash", None)
    print(json.dumps(result, indent=2))
    return 0 if status.activated else 2


if __name__ == "__main__":
    sys.exit(main())
