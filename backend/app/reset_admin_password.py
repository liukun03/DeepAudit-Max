"""Reset a system administrator password from a shell inside the backend container."""

from __future__ import annotations

import argparse
import asyncio
import sys
from collections.abc import Callable

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.permissions import is_system_admin
from app.core.security import get_password_hash
from app.db.init_db import DEFAULT_ADMIN_PASSWORD, DEFAULT_ADMIN_USERNAME
from app.db.session import AsyncSessionLocal
from app.models.user import User

MIN_PASSWORD_LENGTH = 6
MAX_PASSWORD_BYTES = 72

SessionFactory = Callable[[], AsyncSession]


def _parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="reset-admin-password",
        description="重置系统管理员密码（忘记 admin 密码时在容器或 shell 中执行）。",
    )
    parser.add_argument(
        "--username",
        default=DEFAULT_ADMIN_USERNAME,
        help=f"要重置的系统管理员用户名（默认 {DEFAULT_ADMIN_USERNAME}）",
    )
    parser.add_argument(
        "--password",
        help=f"新密码；省略时重置为默认初始密码 {DEFAULT_ADMIN_PASSWORD}",
    )
    return parser.parse_args(argv)


def _validate_password(password: str) -> str:
    if (
        len(password.strip()) < MIN_PASSWORD_LENGTH
        or len(password.encode("utf-8")) > MAX_PASSWORD_BYTES
    ):
        raise ValueError(
            f"密码至少需要 {MIN_PASSWORD_LENGTH} 个非空白字符，且不能超过 {MAX_PASSWORD_BYTES} 个 UTF-8 字节"
        )
    return password


async def reset_admin_password(
    username: str = DEFAULT_ADMIN_USERNAME,
    password: str | None = None,
    *,
    session_factory: SessionFactory = AsyncSessionLocal,
) -> str:
    target_username = username.strip()
    if not target_username:
        raise ValueError("用户名不能为空")
    new_password = _validate_password(DEFAULT_ADMIN_PASSWORD if password is None else password)

    hashed_password = await asyncio.to_thread(get_password_hash, new_password)
    async with session_factory() as db:
        try:
            user = await db.scalar(
                select(User)
                .where(func.lower(User.username) == target_username.lower())
                .limit(1)
                .with_for_update()
            )
            if user is None:
                raise LookupError(f"未找到用户名（工号）为 {target_username} 的用户")
            if not is_system_admin(user):
                raise PermissionError(f"用户 {target_username} 不是系统管理员")
            user.hashed_password = hashed_password
            user.must_change_password = False
            user.token_version = (user.token_version or 0) + 1
            await db.commit()
            return user.username or target_username
        except Exception:
            await db.rollback()
            raise


def main(argv: list[str] | None = None) -> int:
    args = _parse_args(argv)
    try:
        username = asyncio.run(reset_admin_password(args.username, args.password))
    except (ValueError, LookupError, PermissionError) as exc:
        print(f"❌ {exc}", file=sys.stderr)
        return 1
    except Exception as exc:
        print(f"❌ 重置管理员密码失败：{exc}", file=sys.stderr)
        return 1
    if args.password is None:
        print(f"✅ 已将系统管理员 {username} 的密码重置为默认初始密码：{DEFAULT_ADMIN_PASSWORD}")
    else:
        print(f"✅ 已重置系统管理员 {username} 的密码。")
    print("该账户的旧登录会话已失效，请使用新密码重新登录。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
