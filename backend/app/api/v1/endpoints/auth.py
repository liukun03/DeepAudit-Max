import asyncio
from collections import OrderedDict, deque
from datetime import timedelta
from math import ceil
from threading import Lock
from time import monotonic
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.security import OAuth2PasswordRequestForm
from pydantic import BaseModel, EmailStr, model_validator
from sqlalchemy import func, or_
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select

from app.core import security
from app.core.config import settings
from app.db.session import get_db
from app.models.user import APPROVAL_STATUS_APPROVED, APPROVAL_STATUS_PENDING, User
from app.schemas.token import Token
from app.schemas.user import DEFAULT_INITIAL_PASSWORD
from app.schemas.user import User as UserSchema
from app.services.log_center import record_log
from app.services.system_settings import (
    get_public_registration_enabled,
    get_registration_approval_required,
)

router = APIRouter()

_login_attempts: OrderedDict[tuple[str, str], deque[float]] = OrderedDict()
_login_attempts_lock = Lock()


def reset_login_rate_limiter() -> None:
    with _login_attempts_lock:
        _login_attempts.clear()


def _limit_login(client_ip: str, email: str) -> None:
    key = (client_ip, email.strip().casefold())
    with _login_attempts_lock:
        now = monotonic()
        cutoff = now - settings.LOGIN_RATE_LIMIT_WINDOW_SECONDS
        # Buckets are ordered by their last admitted attempt, including one-off clients.
        while _login_attempts and next(iter(_login_attempts.values()))[-1] <= cutoff:
            _login_attempts.popitem(last=False)
        attempts = _login_attempts.setdefault(key, deque())
        while attempts and attempts[0] <= cutoff:
            attempts.popleft()
        if len(attempts) >= settings.LOGIN_RATE_LIMIT_MAX_ATTEMPTS:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="登录尝试过于频繁，请稍后重试",
                headers={"Retry-After": str(ceil(attempts[0] - cutoff))},
            )
        attempts.append(now)
        _login_attempts.move_to_end(key)


class RegisterRequest(BaseModel):
    username: str | None = None
    email: EmailStr | None = None
    password: str
    full_name: str

    @model_validator(mode="after")
    def require_login_identifier(self):
        if not self.username and not self.email:
            raise ValueError("用户名（工号）和邮箱至少填写一项")
        return self


@router.post("/login", response_model=Token)
async def login(
    db: AsyncSession = Depends(get_db),
    form_data: OAuth2PasswordRequestForm = Depends(),
    request: Request = None,
) -> Any:
    """
    OAuth2 compatible token login, get an access token for future requests.
    Username field accepts either the employee-ID username or the email address.
    """
    client_ip = request.client.host if request is not None and request.client else "unknown"
    identifier = form_data.username.strip()
    path = request.url.path if request is not None else f"{settings.API_V1_STR}/auth/login"
    try:
        _limit_login(client_ip, form_data.username)
    except HTTPException as exc:
        if exc.status_code == status.HTTP_429_TOO_MANY_REQUESTS:
            await record_log(
                category="auth",
                action="auth.login.rate_limited",
                level="warning",
                success=False,
                username=identifier,
                module="auth",
                method="POST",
                path=path,
                status_code=429,
                detail={"reason": exc.detail},
                request=request,
            )
        raise
    result = await db.execute(
        select(User).where(
            or_(
                func.lower(User.username) == identifier.lower(),
                func.lower(User.email) == identifier.lower(),
            )
        )
    )
    user = result.scalars().first()

    if not user or not await asyncio.to_thread(
        security.verify_password, form_data.password, user.hashed_password
    ):
        await record_log(
            category="auth",
            action="auth.login.failed",
            level="warning",
            success=False,
            username=identifier,
            module="auth",
            method="POST",
            path=path,
            status_code=400,
            detail={"reason": "invalid_credentials"},
            request=request,
        )
        raise HTTPException(status_code=400, detail="用户名（工号）或邮箱和密码错误")
    elif not user.is_active:
        await record_log(
            category="auth",
            action="auth.login.blocked",
            level="warning",
            success=False,
            user=user,
            module="auth",
            method="POST",
            path=path,
            status_code=400,
            detail={"reason": "disabled"},
            request=request,
        )
        raise HTTPException(status_code=400, detail="用户已被禁用")
    elif getattr(user, "approval_status", APPROVAL_STATUS_APPROVED) == APPROVAL_STATUS_PENDING:
        await record_log(
            category="auth",
            action="auth.login.blocked",
            level="warning",
            success=False,
            user=user,
            module="auth",
            method="POST",
            path=path,
            status_code=400,
            detail={"reason": "pending_approval"},
            request=request,
        )
        raise HTTPException(status_code=400, detail="账号正在等待管理员审批，审批通过后方可登录")

    access_token_expires = timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    await record_log(
        category="auth",
        action="auth.login.success",
        user=user,
        module="auth",
        method="POST",
        path=path,
        status_code=200,
        request=request,
    )
    return {
        "access_token": security.create_access_token(
            user.id, expires_delta=access_token_expires, token_version=user.token_version
        ),
        "token_type": "bearer",
        "must_change_password": getattr(user, "must_change_password", False) is True,
    }


@router.post("/register", response_model=UserSchema)
async def register(
    *,
    db: AsyncSession = Depends(get_db),
    user_in: RegisterRequest,
    request: Request = None,
) -> Any:
    """
    Register a new user.
    """
    path = request.url.path if request is not None else f"{settings.API_V1_STR}/auth/register"
    if not await get_public_registration_enabled(db):
        await record_log(
            category="auth",
            action="auth.register.disabled",
            level="warning",
            success=False,
            username=user_in.username or user_in.email,
            module="auth",
            method="POST",
            path=path,
            status_code=403,
            request=request,
        )
        raise HTTPException(status_code=403, detail="公开注册已关闭，请联系管理员创建账户")
    approval_required = await get_registration_approval_required(db)
    email = user_in.email.strip() if user_in.email else None
    email = email or None
    username = user_in.username.strip() if user_in.username else None
    if not username and email:
        username = email.split("@", 1)[0].strip() or "user"
    if not username:
        raise HTTPException(status_code=400, detail="用户名（工号）不能为空")
    conditions = [func.lower(User.username) == username.lower()]
    if email:
        conditions.append(func.lower(User.email) == email.lower())
    result = await db.execute(select(User).where(or_(*conditions)))
    existing_user = result.scalars().first()
    if existing_user is not None:
        existing_email = (getattr(existing_user, "email", None) or "").lower()
        detail = (
            "该邮箱已被注册"
            if email and existing_email == email.lower()
            else "该用户名（工号）已被占用"
        )
        await record_log(
            category="auth",
            action="auth.register.duplicate",
            level="warning",
            success=False,
            username=username,
            module="auth",
            method="POST",
            path=path,
            status_code=400,
            detail={"reason": detail},
            request=request,
        )
        raise HTTPException(status_code=400, detail=detail)

    password = user_in.password or DEFAULT_INITIAL_PASSWORD
    # Create new user using the same defaults as administrator-created accounts.
    db_user = User(
        username=username,
        email=email,
        hashed_password=await asyncio.to_thread(security.get_password_hash, password),
        must_change_password=password == DEFAULT_INITIAL_PASSWORD,
        full_name=user_in.full_name,
        is_active=True,
        is_superuser=False,
        role="member",
        approval_status=(
            APPROVAL_STATUS_PENDING if approval_required else APPROVAL_STATUS_APPROVED
        ),
    )
    db.add(db_user)
    await db.commit()
    await db.refresh(db_user)
    await record_log(
        category="auth",
        action="auth.register.success",
        user=db_user,
        module="auth",
        method="POST",
        path=path,
        status_code=200,
        detail={"approval_status": db_user.approval_status},
        request=request,
    )
    return db_user
