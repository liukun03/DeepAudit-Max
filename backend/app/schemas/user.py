from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, field_validator, model_validator

from app.core.permissions import SystemRole

DEFAULT_INITIAL_PASSWORD = "Admin@123"


def _normalize_username(value: str | None) -> str | None:
    if value is None:
        return None
    username = value.strip()
    if not username:
        raise ValueError("用户名（工号）不能为空")
    if len(username) > 100:
        raise ValueError("用户名（工号）不能超过 100 个字符")
    return username


class UserBase(BaseModel):
    username: str | None = None
    email: EmailStr | None = None
    is_active: bool | None = True
    is_superuser: bool = False
    full_name: str | None = None
    phone: str | None = None
    avatar_url: str | None = None
    role: SystemRole = "member"
    github_username: str | None = None
    gitlab_username: str | None = None

    @field_validator("username", mode="before")
    @classmethod
    def validate_username(cls, value):
        if isinstance(value, str):
            return _normalize_username(value)
        return value


class UserSummary(BaseModel):
    """Minimal user identity that is safe to embed in shared task responses."""

    model_config = ConfigDict(from_attributes=True)

    id: str
    username: str | None = None
    email: str | None = None
    full_name: str | None = None


def _validate_password(password: str, minimum: int) -> str:
    if len(password.strip()) < minimum or len(password.encode("utf-8")) > 72:
        raise ValueError(f"密码至少需要 {minimum} 个非空白字符，且不能超过 72 个 UTF-8 字节")
    return password


class UserCreate(UserBase):
    email: EmailStr | None = None
    password: str = DEFAULT_INITIAL_PASSWORD
    full_name: str
    role: SystemRole | None = None
    is_superuser: bool | None = None

    @model_validator(mode="after")
    def require_login_identifier(self):
        if not self.username and not self.email:
            raise ValueError("用户名（工号）和邮箱至少填写一项")
        return self

    @field_validator("password")
    @classmethod
    def validate_password(cls, value: str) -> str:
        return _validate_password(value, minimum=6)


class UserUpdate(UserBase):
    role: SystemRole | None = None
    is_superuser: bool | None = None
    is_active: bool | None = None
    password: str | None = None

    @field_validator("password")
    @classmethod
    def validate_password(cls, value: str | None) -> str | None:
        return _validate_password(value, minimum=1) if value is not None else None


class UserInDBBase(UserBase):
    model_config = ConfigDict(from_attributes=True)

    id: str
    approval_status: Literal["pending", "approved"] = "approved"
    must_change_password: bool = False
    created_at: object | None = None
    updated_at: object | None = None


class User(UserInDBBase):
    pass


class UserListResponse(BaseModel):
    users: list[User]
    total: int
    skip: int
    limit: int
