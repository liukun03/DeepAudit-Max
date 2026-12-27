from fastapi import Depends, HTTPException, Request, status
from fastapi.security import OAuth2PasswordBearer
from jose import JWTError, jwt
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select

from app.core import security
from app.core.config import settings
from app.core.permissions import require_system_admin
from app.db.session import get_db
from app.models.user import APPROVAL_STATUS_APPROVED, APPROVAL_STATUS_PENDING, User
from app.schemas import token as token_schema

reusable_oauth2 = OAuth2PasswordBearer(tokenUrl=f"{settings.API_V1_STR}/auth/login")


async def get_current_user(
    db: AsyncSession = Depends(get_db),
    token: str = Depends(reusable_oauth2),
    request: Request = None,
) -> User:
    credentials_error = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="无法验证凭据",
        headers={"WWW-Authenticate": "Bearer"},
    )
    try:
        payload = jwt.decode(token, settings.SECRET_KEY, algorithms=[security.ALGORITHM])
        token_data = token_schema.TokenPayload(**payload)
    except (JWTError, ValidationError):
        raise credentials_error from None

    token_version = payload.get("tv", 0)
    if type(token_version) is not int or not 0 <= token_version <= 2**31 - 1:
        raise credentials_error
    result = await db.execute(
        select(User).where(User.id == token_data.sub, User.token_version == token_version)
    )
    user = result.scalars().first()

    if not user:
        existing = await db.execute(select(User.id).where(User.id == token_data.sub))
        if existing.scalars().first() is not None:
            raise credentials_error
        raise HTTPException(status_code=404, detail="用户不存在")
    if not user.is_active:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="用户已被禁用")
    if getattr(user, "approval_status", APPROVAL_STATUS_APPROVED) == APPROVAL_STATUS_PENDING:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="账号正在等待管理员审批，审批通过后方可登录",
        )
    if request is not None and getattr(user, "must_change_password", False) is True:
        if not request.url.path.rstrip("/").endswith("/users/me"):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="请先修改初始密码",
            )
    if request is not None:
        request.state.user = user
    return user


async def get_current_admin(
    current_user: User = Depends(get_current_user),
) -> User:
    return require_system_admin(current_user)


get_current_active_superuser = get_current_admin
