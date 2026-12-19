"""Hardware fingerprint utilities for the offline licensing service.

Each component is ``sha256(normalize(raw_value))``. The normalisation and hashing
are unchanged from the original implementation so that values which the old
``wmic``-based collector could read hash to exactly the same digest.

Windows collection uses a single PowerShell ``Get-CimInstance`` call (``wmic`` is
removed on current Windows 11 builds); ``wmic`` remains as a secondary fallback.

Matching is tolerant: besides the primary value of each component we also accept
"alternate" values that older collectors may have produced on this machine
(hostname fallback for system_uuid, any attached disk serial, any physical MAC),
and components the reference could not read (sentinel values such as
``unknown-disk``) are ignored instead of counted.
"""
from __future__ import annotations

import hashlib
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import threading
import uuid
from typing import Dict, Iterable, Optional, Set

try:  # pragma: no cover - platform specific dependency
    import winreg  # type: ignore
except Exception:  # noqa: BLE001
    winreg = None  # type: ignore


_NORMALIZE_RE = re.compile(r"[^a-z0-9]+")
_HEX64_RE = re.compile(r"^[0-9a-f]{64}$")
FINGERPRINT_VERSION = 1
MATCH_THRESHOLD = 0.7
# A license only matches when, in addition to the ratio threshold, enough
# *known* components actually matched (prevents a license whose reference only
# contains e.g. cpu_info from matching any machine with the same CPU).
MIN_MATCHED_WEIGHT = 50
MIN_MATCHED_STRONG_COMPONENTS = 2
COMPONENT_WEIGHTS: Dict[str, int] = {
    "system_uuid": 30,
    "disk_serial": 25,
    "mac_address": 20,
    "os_install_id": 20,
    "cpu_info": 5,
}
STRONG_COMPONENTS = ("system_uuid", "disk_serial", "mac_address", "os_install_id")

_SUBPROCESS_TIMEOUT = 20
# The single PowerShell CIM query takes 5-12 s on a normal machine and more on a busy one.
_CIM_TIMEOUT = 60
_CREATE_NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0

# Raw values that mean "could not be read" (old fallbacks) or are well-known
# placeholder values shared by many machines. Their hashes never count as a match.
_SENTINEL_RAW_VALUES = (
    "unknown",
    "unknown-node",
    "unknown-cpu",
    "unknown-disk",
    "unknown-mac",
    "unknown-os",
    "none",
    "0",
    "00000000-0000-0000-0000-000000000000",
    "ffffffff-ffff-ffff-ffff-ffffffffffff",
    "03000200-0400-0500-0006-000700080009",
    "to be filled by o.e.m.",
    "default string",
    "system serial number",
    "not applicable",
    "not specified",
    "123456789",
)


def _normalize(value: str | int | None) -> str:
    if value is None:
        return "unknown"
    if isinstance(value, int):
        value = f"{value:012x}"
    result = _NORMALIZE_RE.sub("", str(value).lower())
    return result or "unknown"


def _hash_value(value: str | int | None) -> str:
    return hashlib.sha256(_normalize(value).encode("utf-8")).hexdigest()


SENTINEL_HASHES: Set[str] = {_hash_value(v) for v in _SENTINEL_RAW_VALUES}


def _is_real(value: str | int | None) -> bool:
    """True when a raw identifier is present and not a placeholder."""
    if value is None:
        return False
    normalized = _normalize(value)
    if normalized == "unknown" or set(normalized) <= {"0"} or set(normalized) <= {"f"}:
        return False
    return _hash_value(value) not in SENTINEL_HASHES


def is_known_component(value: object) -> bool:
    """True when a hashed component carries real information."""
    return isinstance(value, str) and bool(_HEX64_RE.match(value)) and value not in SENTINEL_HASHES


# ---------------------------------------------------------------------------
# Low level helpers
# ---------------------------------------------------------------------------

def _run_command(command: list[str]) -> Optional[str]:
    """Run a command and return its last non-empty output line (legacy helper)."""
    lines = _run_command_lines(command)
    return lines[-1] if lines else None


def _run_command_lines(command: list[str], timeout: float = _SUBPROCESS_TIMEOUT) -> list[str]:
    try:
        output = subprocess.check_output(  # type: ignore[call-overload]
            command,
            stdin=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            text=True,
            timeout=timeout,
            creationflags=_CREATE_NO_WINDOW,
        )
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired, FileNotFoundError, OSError):
        return []
    return [line.strip() for line in output.splitlines() if line.strip()]


def _powershell_exe() -> Optional[str]:
    system_root = os.environ.get("SystemRoot") or os.environ.get("WINDIR") or r"C:\Windows"
    candidate = os.path.join(system_root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
    if os.path.exists(candidate):
        return candidate
    return shutil.which("powershell.exe") or shutil.which("pwsh.exe")


_PS_SCRIPT = r"""
$ErrorActionPreference = 'SilentlyContinue'
$r = [ordered]@{}
$r.uuid = [string](Get-CimInstance -ClassName Win32_ComputerSystemProduct).UUID
$r.bios = [string](Get-CimInstance -ClassName Win32_BIOS).SerialNumber
$r.board = [string](Get-CimInstance -ClassName Win32_BaseBoard).SerialNumber
$r.disks = @(Get-CimInstance -ClassName Win32_DiskDrive | Sort-Object Index | ForEach-Object { [string]$_.SerialNumber })
$boot = ''
$ld = Get-CimInstance -ClassName Win32_LogicalDisk -Filter ("DeviceID='" + $env:SystemDrive + "'")
if ($ld) {
  $part = Get-CimAssociatedInstance -InputObject $ld -ResultClassName Win32_DiskPartition | Select-Object -First 1
  if ($part) {
    $dd = Get-CimAssociatedInstance -InputObject $part -ResultClassName Win32_DiskDrive | Select-Object -First 1
    if ($dd) { $boot = [string]$dd.SerialNumber }
  }
}
$r.bootdisk = $boot
$r.macs = @(Get-CimInstance -Namespace root/StandardCimv2 -ClassName MSFT_NetAdapter | Where-Object { $_.HardwareInterface -and -not $_.Virtual } | ForEach-Object { [string]$_.PermanentAddress })
$r | ConvertTo-Json -Compress -Depth 3
"""


def _query_windows_cim() -> Dict[str, object]:
    exe = _powershell_exe()
    if not exe:
        return {}
    lines = _run_command_lines(
        [exe, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", _PS_SCRIPT],
        timeout=_CIM_TIMEOUT,
    )
    for line in reversed(lines):
        if line.startswith("{"):
            try:
                data = json.loads(line)
                return data if isinstance(data, dict) else {}
            except json.JSONDecodeError:
                return {}
    return {}


def _wmic_values(*args: str) -> list[str]:
    """Secondary fallback for systems that still ship wmic. Skips the header line."""
    if not shutil.which("wmic"):
        return []
    lines = _run_command_lines(["wmic", *args])
    return lines[1:] if len(lines) > 1 else []


def _as_list(value: object) -> list[str]:
    if value is None:
        return []
    if isinstance(value, list):
        return [str(v).strip() for v in value if v is not None and str(v).strip()]
    text = str(value).strip()
    return [text] if text else []


def _mac_is_universal(mac_hex: str) -> bool:
    """True for a burned-in (universally administered, unicast) MAC address.

    Bit 0x01 of the first octet = multicast (Python's uuid.getnode() random
    fallback sets it); bit 0x02 = locally administered (virtual adapters and
    randomised Wi-Fi addresses).
    """
    if len(mac_hex) != 12:
        return False
    try:
        first_octet = int(mac_hex[:2], 16)
        value = int(mac_hex, 16)
    except ValueError:
        return False
    if value == 0 or value == 0xFFFFFFFFFFFF:
        return False
    return (first_octet & 0x03) == 0


def _getnode_mac() -> Optional[str]:
    node = uuid.getnode()
    mac = f"{node:012x}"
    return mac if _mac_is_universal(mac) else None


# ---------------------------------------------------------------------------
# Raw collection (cached for the lifetime of the process)
# ---------------------------------------------------------------------------

_raw_lock = threading.Lock()
_raw_cache: Optional[Dict[str, object]] = None


def _collect_raw_windows() -> Dict[str, object]:
    cim = _query_windows_cim()

    uuid_raw = str(cim.get("uuid") or "").strip()
    bios = str(cim.get("bios") or "").strip()
    board = str(cim.get("board") or "").strip()
    disks = _as_list(cim.get("disks"))
    boot = str(cim.get("bootdisk") or "").strip()
    macs = [_normalize(m) for m in _as_list(cim.get("macs"))]

    if not uuid_raw:
        values = _wmic_values("csproduct", "get", "uuid")
        uuid_raw = values[-1] if values else ""
    if not bios:
        values = _wmic_values("bios", "get", "serialnumber")
        bios = values[-1] if values else ""
    if not disks:
        disks = _wmic_values("diskdrive", "get", "SerialNumber")

    return {
        "uuid": uuid_raw,
        "bios": bios,
        "board": board,
        "disks": disks,
        "bootdisk": boot,
        "macs": macs,
    }


def _read_first_line(paths: Iterable[str]) -> Optional[str]:
    for path in paths:
        try:
            with open(path, "r", encoding="utf-8", errors="ignore") as file:
                data = file.read().strip()
                if data:
                    return data
        except OSError:
            continue
    return None


def _collect_raw_other(system: str) -> Dict[str, object]:
    uuid_raw = ""
    disks: list[str] = []
    if system == "Linux":
        uuid_raw = _read_first_line(("/sys/class/dmi/id/product_uuid", "/sys/devices/virtual/dmi/id/product_uuid")) or ""
        disk = _read_first_line(("/sys/class/block/sda/device/serial", "/sys/class/dmi/id/product_serial"))
        disks = [disk] if disk else []
    elif system == "Darwin":
        out = "\n".join(_run_command_lines(["ioreg", "-rd1", "-c", "IOPlatformExpertDevice"]))
        match = re.search(r'"IOPlatformUUID"\s*=\s*"([^"]+)"', out)
        if match:
            uuid_raw = match.group(1)
        out = "\n".join(_run_command_lines(["system_profiler", "SPSerialATADataType"]))
        match = re.search(r"Serial Number: (.+)", out)
        if match:
            disks = [match.group(1)]
    return {"uuid": uuid_raw, "bios": "", "board": "", "disks": disks, "bootdisk": "", "macs": []}


def _collect_raw() -> Dict[str, object]:
    global _raw_cache
    with _raw_lock:
        if _raw_cache is None:
            system = platform.system()
            raw = _collect_raw_windows() if system == "Windows" else _collect_raw_other(system)
            raw["system"] = system
            raw["hostname"] = platform.node() or ""
            raw["getnode"] = _getnode_mac()
            # Do not keep a failed read (e.g. the hardware query timed out on a busy
            # machine): the next call retries instead of reporting "unknown" until restart.
            if system != "Windows" or any(raw.get(k) for k in ("uuid", "bios", "board", "disks", "macs")):
                _raw_cache = raw
            return raw
        return _raw_cache


def reset_cache() -> None:
    """Forget cached hardware data (tests)."""
    global _raw_cache
    with _raw_lock:
        _raw_cache = None


# ---------------------------------------------------------------------------
# Component getters (raw values)
# ---------------------------------------------------------------------------

def get_system_uuid() -> str:
    raw = _collect_raw()
    for candidate in (raw.get("uuid"), raw.get("bios"), raw.get("board")):
        if _is_real(candidate):  # type: ignore[arg-type]
            return str(candidate)
    return "unknown-node"


def get_cpu_identifier() -> str:
    return platform.processor() or platform.machine() or "unknown-cpu"


def get_disk_serial() -> str:
    raw = _collect_raw()
    boot = raw.get("bootdisk")
    if _is_real(boot):  # type: ignore[arg-type]
        return str(boot)
    for disk in raw.get("disks") or []:  # type: ignore[union-attr]
        if _is_real(disk):
            return str(disk)
    return "unknown-disk"


def _physical_macs() -> list[str]:
    raw = _collect_raw()
    macs = [m for m in (raw.get("macs") or []) if _mac_is_universal(str(m))]  # type: ignore[union-attr]
    return sorted(set(macs))


def get_mac_address() -> str:
    macs = _physical_macs()
    if macs:
        return macs[0]
    node = _collect_raw().get("getnode")
    return str(node) if node else "unknown-mac"


def get_os_install_id() -> str:
    system = platform.system()
    if system == "Windows" and winreg is not None:
        try:
            with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\Microsoft\Cryptography") as key:  # type: ignore[arg-type]
                value, _ = winreg.QueryValueEx(key, "MachineGuid")
                if value:
                    return str(value)
        except OSError:
            pass
    elif system == "Linux":
        data = _read_first_line(("/etc/machine-id", "/var/lib/dbus/machine-id"))
        if data:
            return data
    elif system == "Darwin":
        out = "\n".join(_run_command_lines(["ioreg", "-rd1", "-c", "IOPlatformExpertDevice"]))
        match = re.search(r'"IOPlatformSerialNumber"\s*=\s*"([^"]+)"', out)
        if match:
            return match.group(1)
    return "unknown-os"


# ---------------------------------------------------------------------------
# Fingerprint
# ---------------------------------------------------------------------------

def collect_fingerprint_components() -> Dict[str, str]:
    return {
        "system_uuid": _hash_value(get_system_uuid()),
        "disk_serial": _hash_value(get_disk_serial()),
        "mac_address": _hash_value(get_mac_address()),
        "cpu_info": _hash_value(get_cpu_identifier()),
        "os_install_id": _hash_value(get_os_install_id()),
    }


def collect_component_alternates() -> Dict[str, Set[str]]:
    """All hashes that legitimately identify this machine, per component.

    Includes values produced by the previous (wmic/hostname/getnode based)
    collector so that licenses issued before this change keep validating.
    """
    raw = _collect_raw()
    primary = collect_fingerprint_components()
    alternates: Dict[str, Set[str]] = {key: {value} for key, value in primary.items()}

    for candidate in (raw.get("uuid"), raw.get("bios"), raw.get("board")):
        if _is_real(candidate):  # type: ignore[arg-type]
            alternates["system_uuid"].add(_hash_value(candidate))  # type: ignore[arg-type]
    hostname = raw.get("hostname")
    if hostname:
        # Old collector fell back to the hostname when wmic was unavailable.
        alternates["system_uuid"].add(_hash_value(hostname))  # type: ignore[arg-type]

    for disk in list(raw.get("disks") or []) + [raw.get("bootdisk")]:  # type: ignore[operator]
        if _is_real(disk):
            alternates["disk_serial"].add(_hash_value(disk))

    for mac in _physical_macs():
        alternates["mac_address"].add(_hash_value(mac))
    if raw.get("getnode"):
        alternates["mac_address"].add(_hash_value(raw.get("getnode")))  # type: ignore[arg-type]

    # Sentinels never count as evidence.
    return {key: {v for v in values if is_known_component(v)} for key, values in alternates.items()}


def compute_fingerprint_hash(components: Dict[str, str]) -> str:
    ordered = ":".join(f"{key}:{components.get(key, 'unknown')}" for key in sorted(COMPONENT_WEIGHTS))
    return hashlib.sha256(ordered.encode("utf-8")).hexdigest()


_fingerprint_cache: Optional[Dict[str, object]] = None


def build_fingerprint() -> Dict[str, object]:
    global _fingerprint_cache
    if _fingerprint_cache is not None and _raw_cache is not None:
        return {**_fingerprint_cache, "components": dict(_fingerprint_cache["components"])}  # type: ignore[arg-type]

    components = collect_fingerprint_components()
    digest = compute_fingerprint_hash(components)

    if os.getenv("LICENSE_SERVICE_DEBUG", "0") == "1":
        known = sum(1 for v in components.values() if is_known_component(v))
        print(f"[license_service] Hardware fingerprint: {known}/{len(components)} components known, "
              f"hash prefix {digest[:12]}", file=sys.stderr)

    _fingerprint_cache = {
        "version": FINGERPRINT_VERSION,
        "components": components,
        "hash": digest,
    }
    return {**_fingerprint_cache, "components": dict(components)}


def match_details(
    reference: Dict[str, str],
    candidate: Dict[str, str],
    alternates: Optional[Dict[str, Set[str]]] = None,
) -> Dict[str, object]:
    """Compare a reference (licensed) component set against this machine.

    Reference components that are unknown/sentinel are ignored. A candidate
    component matches when the reference value equals the candidate's primary
    value or one of its alternates.
    """
    matched_weight = 0
    known_weight = 0
    matched_strong = 0
    matched: list[str] = []
    for key, weight in COMPONENT_WEIGHTS.items():
        ref_val = reference.get(key)
        if not is_known_component(ref_val):
            continue
        known_weight += weight
        accepted = set(alternates.get(key, set())) if alternates else set()
        cand_val = candidate.get(key)
        if is_known_component(cand_val):
            accepted.add(cand_val)  # type: ignore[arg-type]
        if ref_val in accepted:
            matched_weight += weight
            matched.append(key)
            if key in STRONG_COMPONENTS:
                matched_strong += 1

    score = (matched_weight / known_weight) if known_weight else 0.0
    ok = (
        score >= MATCH_THRESHOLD
        and matched_weight >= MIN_MATCHED_WEIGHT
        and matched_strong >= MIN_MATCHED_STRONG_COMPONENTS
    )
    return {
        "score": score,
        "matched_weight": matched_weight,
        "known_weight": known_weight,
        "matched_strong": matched_strong,
        "matched": matched,
        "ok": ok,
    }


def fingerprint_match_score(reference: Dict[str, str], candidate: Dict[str, str]) -> float:
    return float(match_details(reference, candidate)["score"])  # type: ignore[arg-type]


def build_hardware_hash() -> str:
    """Compatibility shim returning only the composite fingerprint hash."""
    fingerprint = build_fingerprint()
    return fingerprint["hash"]  # type: ignore[return-value]
