"""Pydantic schemas for the licensing backend API."""
from __future__ import annotations

from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, EmailStr, Field


class RegisterRequest(BaseModel):
    email: EmailStr
    password: str = Field(..., min_length=6)
    plan_id: str = Field(default="monthly")


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class ForgotPasswordRequest(BaseModel):
    email: EmailStr


class ResetPasswordRequest(BaseModel):
    email: EmailStr
    code: str = Field(..., pattern=r"^\d{6}$")
    new_password: str = Field(..., min_length=6)


class AuthResponse(BaseModel):
    token: str


class ActivationRequest(BaseModel):
    system_token: str = Field(..., min_length=16)
    license_id: Optional[str] = None


class ResetRequest(BaseModel):
    license_id: str


class FingerprintComponents(BaseModel):
    system_uuid: str
    disk_serial: str
    mac_address: str
    os_install_id: str
    cpu_info: str


class FingerprintPayload(BaseModel):
    version: int = Field(..., ge=1)
    hash: str = Field(..., min_length=64, max_length=64)
    components: FingerprintComponents


class LicenseInfo(BaseModel):
    license_id: str
    license_type: Optional[str] = None
    features: List[str]
    fingerprint: Optional[FingerprintPayload]
    issued_at: datetime
    expires_at: Optional[datetime]
    last_match_score: Optional[float] = None


class DashboardResponse(BaseModel):
    email: EmailStr
    licenses: List[LicenseInfo]


class LicenseTokenResponse(BaseModel):
    license_token: str
    license: LicenseInfo