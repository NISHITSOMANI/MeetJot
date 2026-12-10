"""Utilities for validating and scoring device fingerprints.

Must stay in sync with app/license_service/hardware.py (weights, sentinel values,
composite hash algorithm).
"""
from __future__ import annotations

import hashlib
import re
from typing import Dict

FINGERPRINT_VERSION = 1
MATCH_THRESHOLD = 0.7
MIN_MATCHED_WEIGHT = 50
MIN_MATCHED_STRONG_COMPONENTS = 2
# Activation requires at least this much *known* (non-placeholder) weight.
MIN_KNOWN_WEIGHT = 50
MIN_KNOWN_STRONG_COMPONENTS = 2
COMPONENT_WEIGHTS: Dict[str, int] = {
    "system_uuid": 30,
    "disk_serial": 25,
    "mac_address": 20,
    "os_install_id": 20,
    "cpu_info": 5,
}
STRONG_COMPONENTS = ("system_uuid", "disk_serial", "mac_address", "os_install_id")

_HEX64_RE = re.compile(r"^[0-9a-f]{64}$")
_NORMALIZE_RE = re.compile(r"[^a-z0-9]+")

# Hashes of "could not read" fallbacks and well-known placeholder identifiers.
_SENTINEL_RAW_VALUES = (
    "unknown", "unknown-node", "unknown-cpu", "unknown-disk", "unknown-mac", "unknown-os",
    "none", "0",
    "00000000-0000-0000-0000-000000000000",
    "ffffffff-ffff-ffff-ffff-ffffffffffff",
    "03000200-0400-0500-0006-000700080009",
    "to be filled by o.e.m.", "default string", "system serial number",
    "not applicable", "not specified", "123456789",
)


def _hash_raw(value: str) -> str:
    normalized = _NORMALIZE_RE.sub("", value.lower()) or "unknown"
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()


SENTINEL_HASHES = {_hash_raw(v) for v in _SENTINEL_RAW_VALUES}


def is_known_component(value: object) -> bool:
    return isinstance(value, str) and bool(_HEX64_RE.match(value)) and value not in SENTINEL_HASHES


def compute_fingerprint_hash(components: Dict[str, str]) -> str:
    ordered = ":".join(f"{key}:{components.get(key, 'unknown')}" for key in sorted(COMPONENT_WEIGHTS))
    return hashlib.sha256(ordered.encode("utf-8")).hexdigest()


def _ensure_fingerprint_structure(fingerprint: dict) -> dict:
    if not isinstance(fingerprint, dict):
        raise ValueError("fingerprint_malformed")

    required_keys = {"version", "components"}
    if not required_keys.issubset(fingerprint):
        raise ValueError("fingerprint_missing_fields")

    if fingerprint["version"] != FINGERPRINT_VERSION:
        raise ValueError("fingerprint_version_mismatch")

    components = fingerprint["components"]
    if not isinstance(components, dict):
        raise ValueError("fingerprint_components_invalid")

    normalized_components: Dict[str, str] = {}
    for key in COMPONENT_WEIGHTS:
        value = components.get(key)
        # Every component must be present as a lowercase 64-hex SHA-256 digest.
        if not isinstance(value, str) or not _HEX64_RE.match(value):
            raise ValueError(f"fingerprint_component_invalid:{key}")
        normalized_components[key] = value

    known_weight = sum(w for k, w in COMPONENT_WEIGHTS.items() if is_known_component(normalized_components[k]))
    known_strong = sum(1 for k in STRONG_COMPONENTS if is_known_component(normalized_components[k]))
    if known_weight < MIN_KNOWN_WEIGHT or known_strong < MIN_KNOWN_STRONG_COMPONENTS:
        raise ValueError("fingerprint_insufficient_hardware_ids")

    return {
        "version": fingerprint["version"],
        # Never trust the client-supplied composite hash: recompute it.
        "hash": compute_fingerprint_hash(normalized_components),
        "components": normalized_components,
    }


def validate_fingerprint_payload(fingerprint: dict) -> dict:
    """Return a sanitized fingerprint payload or raise ValueError."""
    return _ensure_fingerprint_structure(fingerprint)


def match_details(reference: dict, candidate: dict) -> Dict[str, object]:
    ref_components = (reference or {}).get("components") or {}
    cand_components = (candidate or {}).get("components") or {}

    matched = 0
    total = 0
    strong = 0
    for key, weight in COMPONENT_WEIGHTS.items():
        ref_val = ref_components.get(key)
        if not is_known_component(ref_val):
            continue
        total += weight
        if ref_val == cand_components.get(key):
            matched += weight
            if key in STRONG_COMPONENTS:
                strong += 1

    score = matched / total if total else 0.0
    ok = score >= MATCH_THRESHOLD and matched >= MIN_MATCHED_WEIGHT and strong >= MIN_MATCHED_STRONG_COMPONENTS
    return {"score": score, "matched_weight": matched, "known_weight": total, "matched_strong": strong, "ok": ok}


def fingerprint_match_score(reference: dict, candidate: dict) -> float:
    """Return weighted match ratio between two fingerprint payloads."""
    return float(match_details(reference, candidate)["score"])  # type: ignore[arg-type]


def fingerprints_match(reference: dict, candidate: dict) -> bool:
    return bool(match_details(reference, candidate)["ok"])
