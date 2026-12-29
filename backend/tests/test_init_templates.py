import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.orm import selectinload

# isort: split
from app.db.base import Base
from app.models.audit_rule import AuditRule, AuditRuleSet
from app.services.init_templates import (
    LEGACY_OWASP_TOP_10_NAME,
    OWASP_TOP_10_2021_NAME,
    OWASP_TOP_10_2025_NAME,
    init_templates_and_rules,
)


@pytest.fixture
async def init_sessions():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    try:
        yield sessions
    finally:
        await engine.dispose()


async def _load_system_rule_sets(sessions):
    async with sessions() as db:
        result = await db.execute(
            select(AuditRuleSet)
            .options(selectinload(AuditRuleSet.rules))
            .where(AuditRuleSet.is_system.is_(True))
            .order_by(AuditRuleSet.sort_order.asc())
        )
        return {rule_set.name: rule_set for rule_set in result.scalars().all()}


async def test_fresh_initialization_uses_owasp_2025_default_and_is_idempotent(init_sessions):
    async with init_sessions() as db:
        await init_templates_and_rules(db)
        await init_templates_and_rules(db)

    rule_sets = await _load_system_rule_sets(init_sessions)

    assert set(rule_sets) == {
        OWASP_TOP_10_2025_NAME,
        OWASP_TOP_10_2021_NAME,
        "代码质量规则",
        "性能优化规则",
    }

    owasp_2025 = rule_sets[OWASP_TOP_10_2025_NAME]
    owasp_2021 = rule_sets[OWASP_TOP_10_2021_NAME]
    assert owasp_2025.is_default is True
    assert owasp_2025.sort_order == 0
    assert owasp_2021.is_default is False
    assert owasp_2021.sort_order == 1
    assert rule_sets["代码质量规则"].sort_order == 2
    assert rule_sets["性能优化规则"].sort_order == 3

    expected_codes = {f"A{index:02d}" for index in range(1, 11)}
    assert {rule.rule_code for rule in owasp_2025.rules} == expected_codes
    assert {rule.rule_code for rule in owasp_2021.rules} == expected_codes
    assert all(
        rule.reference_url.startswith("https://top10.owasp.org/2025/") for rule in owasp_2025.rules
    )
    assert len(owasp_2025.rules) == 10
    assert len(owasp_2021.rules) == 10


async def test_legacy_owasp_rule_set_is_migrated_in_place(init_sessions):
    async with init_sessions() as db:
        db.add(
            AuditRuleSet(
                id="legacy-owasp-id",
                name=LEGACY_OWASP_TOP_10_NAME,
                description="基于 OWASP Top 10 2021 的安全审计规则集",
                language="all",
                rule_type="security",
                is_default=True,
                is_system=True,
                is_active=True,
                sort_order=0,
            )
        )
        await db.flush()
        db.add(
            AuditRule(
                id="legacy-rule-id",
                rule_set_id="legacy-owasp-id",
                rule_code="A01",
                name="访问控制失效",
                category="security",
            )
        )
        await db.commit()

    async with init_sessions() as db:
        await init_templates_and_rules(db)
        await init_templates_and_rules(db)

    rule_sets = await _load_system_rule_sets(init_sessions)

    assert LEGACY_OWASP_TOP_10_NAME not in rule_sets
    assert set(rule_sets) == {
        OWASP_TOP_10_2025_NAME,
        OWASP_TOP_10_2021_NAME,
        "代码质量规则",
        "性能优化规则",
    }

    migrated = rule_sets[OWASP_TOP_10_2021_NAME]
    assert migrated.id == "legacy-owasp-id"
    assert migrated.is_default is False
    assert migrated.sort_order == 1
    assert "兼容保留" in migrated.description
    assert [rule.id for rule in migrated.rules] == ["legacy-rule-id"]
    assert rule_sets[OWASP_TOP_10_2025_NAME].is_default is True


async def test_duplicate_legacy_rule_set_is_archived_without_deleting_history(init_sessions):
    async with init_sessions() as db:
        db.add_all(
            [
                AuditRuleSet(
                    id="legacy-owasp-id",
                    name=LEGACY_OWASP_TOP_10_NAME,
                    is_default=True,
                    is_system=True,
                    is_active=True,
                ),
                AuditRuleSet(
                    id="current-2021-id",
                    name=OWASP_TOP_10_2021_NAME,
                    is_default=False,
                    is_system=True,
                    is_active=True,
                ),
            ]
        )
        await db.commit()

    async with init_sessions() as db:
        await init_templates_and_rules(db)

    rule_sets = await _load_system_rule_sets(init_sessions)
    assert rule_sets[OWASP_TOP_10_2021_NAME].id == "current-2021-id"
    assert rule_sets[OWASP_TOP_10_2025_NAME].is_default is True

    async with init_sessions() as db:
        legacy = await db.get(AuditRuleSet, "legacy-owasp-id")
        assert legacy.name == f"{OWASP_TOP_10_2021_NAME} (历史兼容)"
        assert legacy.is_system is False
        assert legacy.is_active is False
        assert legacy.is_default is False


async def test_custom_default_rule_set_is_not_overridden_by_system_initialization(init_sessions):
    async with init_sessions() as db:
        db.add(
            AuditRuleSet(
                id="custom-default",
                name="Corp Custom Baseline",
                description="Organization baseline",
                language="all",
                rule_type="custom",
                is_default=True,
                is_system=False,
                is_active=True,
            )
        )
        await db.commit()

    for _ in range(2):
        async with init_sessions() as db:
            await init_templates_and_rules(db)

    rule_sets = await _load_system_rule_sets(init_sessions)
    async with init_sessions() as db:
        custom = await db.get(AuditRuleSet, "custom-default")

    assert custom is not None and custom.is_default is True
    assert rule_sets[OWASP_TOP_10_2025_NAME].is_default is False
    assert rule_sets[OWASP_TOP_10_2021_NAME].is_default is False
