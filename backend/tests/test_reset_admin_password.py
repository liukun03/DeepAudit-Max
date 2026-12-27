"""Shell command that resets a forgotten system administrator password."""

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

import app.reset_admin_password as cli
from app.core.security import get_password_hash, verify_password
from app.db.base import Base
from app.models.user import User
from app.reset_admin_password import DEFAULT_ADMIN_PASSWORD, main, reset_admin_password


@pytest.fixture
async def session_factory(tmp_path):
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'reset-admin.sqlite'}")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    async with factory() as db:
        db.add_all(
            [
                User(
                    username="admin",
                    hashed_password=get_password_hash("OldAdminPass1"),
                    role="admin",
                    is_superuser=True,
                    is_active=True,
                    token_version=2,
                ),
                User(
                    username="member",
                    hashed_password=get_password_hash("MemberPass1"),
                    role="member",
                    is_superuser=False,
                    is_active=True,
                ),
            ]
        )
        await db.commit()
    try:
        yield factory
    finally:
        await engine.dispose()


async def test_reset_admin_password_uses_default_initial_password(session_factory):
    username = await reset_admin_password("admin", session_factory=session_factory)
    assert username == "admin"

    async with session_factory() as db:
        admin = await db.scalar(select(User).where(User.username == "admin"))
        assert admin is not None
        assert verify_password(DEFAULT_ADMIN_PASSWORD, admin.hashed_password)
        assert not verify_password("OldAdminPass1", admin.hashed_password)
        assert admin.token_version == 3
        assert admin.must_change_password is False


async def test_reset_admin_password_accepts_custom_password_and_case_insensitive_username(
    session_factory,
):
    username = await reset_admin_password(
        "ADMIN", "NewAdminPass1", session_factory=session_factory
    )
    assert username == "admin"
    async with session_factory() as db:
        admin = await db.scalar(select(User).where(User.username == "admin"))
        assert verify_password("NewAdminPass1", admin.hashed_password)
        assert not verify_password("OldAdminPass1", admin.hashed_password)


async def test_reset_admin_password_rejects_non_admin_and_missing_users(session_factory):
    async with session_factory() as db:
        member = await db.scalar(select(User).where(User.username == "member"))
        original_hash = member.hashed_password

    with pytest.raises(PermissionError, match="不是系统管理员"):
        await reset_admin_password("member", session_factory=session_factory)
    with pytest.raises(LookupError, match="未找到"):
        await reset_admin_password("missing", session_factory=session_factory)
    with pytest.raises(ValueError, match="用户名不能为空"):
        await reset_admin_password("  ", session_factory=session_factory)
    with pytest.raises(ValueError, match="密码至少需要"):
        await reset_admin_password("admin", "123", session_factory=session_factory)

    async with session_factory() as db:
        member = await db.scalar(select(User).where(User.username == "member"))
        assert member.hashed_password == original_hash


def test_cli_main_resets_default_admin_and_prints_initial_password(monkeypatch, capsys):
    calls = []

    async def fake_reset(username, password=None, **kwargs):
        calls.append((username, password))
        return username

    monkeypatch.setattr(cli, "reset_admin_password", fake_reset)
    assert main([]) == 0
    output = capsys.readouterr().out
    assert "admin" in output
    assert DEFAULT_ADMIN_PASSWORD in output
    assert "旧登录会话已失效" in output
    assert calls == [("admin", None)]


def test_cli_main_supports_custom_password_without_echoing_it(monkeypatch, capsys):
    async def fake_reset(username, password=None, **kwargs):
        assert (username, password) == ("admin", "CustomPass1")
        return username

    monkeypatch.setattr(cli, "reset_admin_password", fake_reset)
    assert main(["--username", "admin", "--password", "CustomPass1"]) == 0
    output = capsys.readouterr().out
    assert "CustomPass1" not in output
    assert "已重置系统管理员 admin 的密码" in output


def test_cli_main_reports_lookup_and_validation_errors(monkeypatch, capsys):
    async def fail_reset(username, password=None, **kwargs):
        raise LookupError(f"未找到用户名（工号）为 {username} 的用户")

    monkeypatch.setattr(cli, "reset_admin_password", fail_reset)
    assert main(["--username", "missing"]) == 1
    error = capsys.readouterr().err
    assert "未找到" in error and "missing" in error
