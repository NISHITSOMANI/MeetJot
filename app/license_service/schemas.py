"""Pydantic models used by the offline licensing FastAPI service."""
from __future__ import annotations

from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, Field


class FingerprintComponents(BaseModel):
    system_uuid: str
    disk_serial: str
    mac_address: str
    os_install_id: str
    cpu_info: str


class Fingerprint(BaseModel):
    version: int = Field(..., ge=1)
    hash: str = Field(..., min_length=64, max_length=64)
    components: FingerprintComponents


class SystemToken(BaseModel):
    app_id: str = Field(..., min_length=1)
    fingerprint: Fingerprint
    timestamp: int


class LicenseToken(BaseModel):
    license_id: str = Field(..., min_length=1)
    fingerprint: Fingerprint
    issued_at: datetime
    expires_at: Optional[datetime] = None
    features: List[str] = Field(default_factory=list)
    signature: str


class LicenseStatusResponse(BaseModel):
    activated: bool
    expiration: Optional[datetime]
    device_bound: bool = Field(...)
    license_id: Optional[str] = Field(None)
    features: List[str] = Field(default_factory=list)
    fingerprint_hash: Optional[str] = None
    match_score: Optional[float] = None
    # Legacy field kept for older renderers ("tampered" for invalid licenses).
    removal_status: Optional[str] = None
    # Negative when expired; None for lifetime licenses or when not activated.
    days_remaining: Optional[float] = None
    # 'active' | 'warning' (< 3 days left) | 'expired' | None (no valid license)
    renewal_status: Optional[str] = None
    # 'ok' | 'expired' | 'hardware_mismatch' | 'invalid_signature' | 'not_activated' | 'clock_skew'
    status_reason: str = "not_activated"
    lifetime: bool = False
