import re
from typing import Literal

import phonenumbers
from pydantic import BaseModel, ConfigDict, Field, field_validator


def strong_password(value: str) -> str:
    if not any(ch.isalpha() for ch in value) or not any(ch.isdigit() for ch in value):
        raise ValueError("Parolda kamida bitta harf va bitta raqam bo‘lsin")
    return value


def valid_login(value: str) -> str:
    value = value.strip().lower()
    if not re.fullmatch(r"[a-z0-9][a-z0-9._-]{2,39}", value):
        raise ValueError("Login 3–40 ta lotin harfi, raqam, nuqta yoki chiziqchadan iborat bo‘lsin")
    return value


class PasswordLoginRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    login: str = Field(min_length=1, max_length=80)
    password: str = Field(min_length=1, max_length=128)
    device_id: str = Field(default="unknown", max_length=200)
    # "admin" comes from the form that only opens the admin panel; it refuses other accounts.
    audience: Literal["employee", "admin"] | None = None

    @field_validator("login")
    @classmethod
    def normalized(cls, value: str) -> str:
        return value.strip().lower()


class GoogleLoginRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    credential: str = Field(min_length=20, max_length=8000)
    device_id: str = Field(default="unknown", max_length=200)


def valid_uz_phone(value: str | None) -> str | None:
    if not value or not value.strip():
        return None
    try:
        parsed = phonenumbers.parse(value, "UZ")
    except phonenumbers.NumberParseException as exc:
        raise ValueError("Telefon raqami noto‘g‘ri") from exc
    if parsed.country_code != 998 or not phonenumbers.is_valid_number(parsed):
        raise ValueError("O‘zbekiston telefon raqamini kiriting")
    return phonenumbers.format_number(parsed, phonenumbers.PhoneNumberFormat.E164)


class EmployeeApplicationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    login: str
    password: str = Field(min_length=8, max_length=128)
    device_id: str = Field(default="unknown", max_length=200)
    full_name: str = Field(min_length=2, max_length=200)
    phone: str | None = None
    organization_id: str | None = None
    organization_name: str = Field(default="", max_length=200)
    department: str = Field(min_length=1, max_length=200)
    region_id: str
    district_id: str | None = None
    verification_reference: str | None = Field(default=None, max_length=200)
    requested_role: str = Field(default="verified_employee", max_length=40)
    is_synthetic: bool = False

    _login = field_validator("login")(valid_login)
    _password = field_validator("password")(strong_password)
    _phone = field_validator("phone")(valid_uz_phone)


class PasswordChangeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)

    _password = field_validator("new_password")(strong_password)


class RefreshRequest(BaseModel):
    refresh_token: str = Field(min_length=20, max_length=500)


class MFAEnrollRequest(BaseModel):
    challenge_token: str


class MFAVerifyRequest(MFAEnrollRequest):
    code: str = Field(pattern=r"^\d{6}$")
    device_id: str = Field(default="unknown", max_length=200)


class ProfileUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    full_name: str | None = Field(default=None, min_length=2, max_length=200)
    language: Literal["uz", "ru", "en"] | None = None
    notification_preferences: dict[str, bool] | None = None
