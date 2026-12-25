#!/usr/bin/env python3
"""基于 golden_v1 样本创建可由界面直接查看的测试项目数据。"""

import argparse
import asyncio
import json
import shutil
import tempfile
from datetime import UTC, datetime, timedelta
from pathlib import Path

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.future import select

from app.core.config import settings
from app.models.agent_task import (
    AgentEvent,
    AgentEventType,
    AgentFinding,
    AgentTask,
    AgentTaskPhase,
    AgentTaskStatus,
    AnalysisMode,
    CriticVerdict,
    EngineMode,
    FindingStatus,
    VerificationTier,
)
from app.models.project import Project
from app.models.user import User
from app.services.zip_storage import get_project_zip_meta, save_project_zip

BACKEND_DIR = Path(__file__).resolve().parents[1]
GOLDEN_DIR = BACKEND_DIR / "eval" / "fixtures" / "golden_v1"
MANIFEST_PATH = GOLDEN_DIR / "manifest.json"
PROJECT_PREFIX = "测试项目 · "

CASE_METADATA = {
    "py_flask_sqli_chain": (
        "Flask SQL 注入链",
        "Python Flask 跨文件 SQL 注入样本，包含路由、服务层和查询构建器调用链。",
        "Python",
    ),
    "py_fastapi_idor_auth": (
        "FastAPI 订单越权",
        "Python FastAPI 订单详情越权访问样本，包含合法访问对照接口。",
        "Python",
    ),
    "py_safe_owasp_control": (
        "Python 安全基线",
        "已完成输入校验和参数化处理的安全对照样本，预期不应产生漏洞发现。",
        "Python",
    ),
    "js_express_ssrf_vuln": (
        "Express SSRF（漏洞版）",
        "Node.js Express 跨文件 SSRF 漏洞样本，URL 过滤可被绕过。",
        "JavaScript",
    ),
    "js_express_ssrf_fixed": (
        "Express SSRF（修复版）",
        "Node.js Express SSRF 修复对照样本，实现了私网和重定向校验。",
        "JavaScript",
    ),
    "ts_archive_path_traversal": (
        "TypeScript 路径遍历",
        "TypeScript 导出文件读取路径遍历样本，包含不完整的路径清理逻辑。",
        "TypeScript",
    ),
    "java_spring_cmdi_chain": (
        "Spring 命令注入链",
        "Java Spring 跨文件操作系统命令注入样本，包含控制器到命令执行器调用链。",
        "Java",
    ),
    "go_gin_sqli_jwt": (
        "Gin SQL 注入与 JWT 绕过",
        "Go Gin 动态排序 SQL 注入及未验证 JWT 签名样本。",
        "Go",
    ),
    "php_deser_chain": (
        "PHP 反序列化链",
        "PHP 跨文件不安全反序列化样本，同时包含安全 JSON 解析对照。",
        "PHP",
    ),
    "cpp_parser_overflow": (
        "C++ 整数溢出",
        "C++ 跨文件整数溢出导致堆缓冲区溢出的样本。",
        "C++",
    ),
}

VULNERABILITY_TITLES = {
    "sql_injection": "跨文件 SQL 注入",
    "idor": "对象级授权缺失（IDOR）",
    "ssrf": "服务端请求伪造（SSRF）",
    "path_traversal": "路径遍历",
    "command_injection": "操作系统命令注入",
    "auth_bypass": "JWT 签名校验缺失",
    "deserialization": "不安全反序列化",
    "memory_corruption": "整数溢出导致内存破坏",
}

SEVERITY_SCORES = {
    "critical": 92.0,
    "high": 78.0,
    "medium": 58.0,
    "low": 35.0,
    "info": 20.0,
}


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--owner-email",
        help="测试项目所属用户邮箱；默认使用第一个启用的管理员账号",
    )
    return parser.parse_args()


async def get_owner(db: AsyncSession, owner_email: str | None) -> User:
    query = select(User).where(User.is_active.is_(True))
    if owner_email:
        query = query.where(User.email == owner_email)
    else:
        query = query.where(User.role == "admin").order_by(User.created_at)
    user = (await db.scalars(query)).first()
    if user is None:
        detail = f"邮箱为 {owner_email} 的启用用户" if owner_email else "启用的管理员账号"
        raise RuntimeError(f"未找到{detail}")
    return user


def load_cases() -> list[dict]:
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    cases = manifest.get("cases", [])
    missing = [case["case_id"] for case in cases if case["case_id"] not in CASE_METADATA]
    if missing:
        raise RuntimeError(f"缺少样本中文元数据: {', '.join(missing)}")
    return cases


def count_files(root: Path) -> int:
    return sum(1 for path in root.rglob("*") if path.is_file())


def read_code_excerpt(
    root: Path, file_path: str, line_start: int | None, line_end: int | None
) -> str | None:
    if not file_path or not line_start:
        return None
    root = root.resolve()
    source_path = (root / file_path).resolve()
    if not source_path.is_relative_to(root) or not source_path.is_file():
        return None
    lines = source_path.read_text(encoding="utf-8", errors="replace").splitlines()
    start = max(0, line_start - 1)
    end = min(len(lines), line_end or line_start)
    return "\n".join(lines[start:end])[:4000] or None


async def create_archive(project_id: str, source_dir: Path, owner_id: str, case_id: str) -> None:
    if await get_project_zip_meta(project_id, owner_id=owner_id) is not None:
        return
    with tempfile.TemporaryDirectory(prefix="deepaudit-test-project-") as temp_dir:
        archive_base = Path(temp_dir) / case_id
        archive_path = Path(shutil.make_archive(str(archive_base), "zip", source_dir))
        await save_project_zip(project_id, str(archive_path), f"{case_id}.zip", owner_id=owner_id)


async def get_or_create_project(
    db: AsyncSession,
    owner: User,
    case: dict,
    now: datetime,
    days_ago: int,
) -> tuple[Project, Path, bool]:
    name, description, language = CASE_METADATA[case["case_id"]]
    full_name = f"{PROJECT_PREFIX}{name}"
    source_dir = GOLDEN_DIR / case["repo_path"]
    project = await db.scalar(
        select(Project).where(Project.owner_id == owner.id, Project.name == full_name)
    )
    created = project is None
    if project is None:
        project = Project(
            name=full_name,
            description=description,
            source_type="zip",
            repository_type="other",
            default_branch="main",
            programming_languages=json.dumps([language], ensure_ascii=False),
            owner_id=owner.id,
            is_active=True,
            created_at=now - timedelta(days=days_ago),
        )
        db.add(project)
        await db.flush()
    else:
        project.description = description
        project.source_type = "zip"
        project.repository_type = "other"
        project.programming_languages = json.dumps([language], ensure_ascii=False)
        project.is_active = True
    await create_archive(project.id, source_dir, owner.id, case["case_id"])
    return project, source_dir, created


async def seed_task(
    db: AsyncSession,
    project: Project,
    source_dir: Path,
    case: dict,
    owner: User,
    now: datetime,
    index: int,
) -> tuple[AgentTask, list[AgentFinding], bool]:
    name, description, _ = CASE_METADATA[case["case_id"]]
    task_name = f"{name} · Agent 安全审计"
    task = await db.scalar(
        select(AgentTask).where(AgentTask.project_id == project.id, AgentTask.name == task_name)
    )
    if task is not None:
        findings = list(
            (
                await db.scalars(
                    select(AgentFinding)
                    .where(AgentFinding.task_id == task.id)
                    .order_by(AgentFinding.file_path, AgentFinding.line_start)
                )
            ).all()
        )
        return task, findings, False

    expected = case.get("expected_findings", [])
    total_files = count_files(source_dir)
    started_at = now - timedelta(days=index + 2, hours=index)
    completed_at = started_at + timedelta(minutes=4 + index)
    vulnerabilities = sorted(
        {item["vulnerability_type"] for item in expected}
        or set(case.get("forbidden_cwe_or_types", []))
    )
    severity_counts = dict.fromkeys(SEVERITY_SCORES, 0)
    for finding in expected:
        severity_counts[finding["severity"]] = severity_counts.get(finding["severity"], 0) + 1
    verified_count = sum(1 for position, _ in enumerate(expected) if position % 2 == 1)
    risk_sum = sum(SEVERITY_SCORES.get(item["severity"], 0.0) for item in expected)
    security_score = max(18.0, 96.0 - risk_sum / max(1, len(expected)))
    quality_score = max(60.0, 94.0 - len(expected) * 3.5)

    task = AgentTask(
        project_id=project.id,
        created_by=owner.id,
        name=task_name,
        description=f"由 golden_v1 样本生成的演示审计数据：{description}",
        task_type=AnalysisMode.AGENT_AUDIT,
        analysis_mode=AnalysisMode.AGENT_AUDIT,
        audit_scope={
            "include": ["**/*"],
            "exclude": [".git/**", "node_modules/**", "__pycache__/**"],
        },
        target_vulnerabilities=vulnerabilities,
        verification_level="analysis_only",
        exclude_patterns=["**/__pycache__/**", "**/node_modules/**"],
        llm_config={"provider": "openai", "model": "gpt-4o", "temperature": 0.1},
        agent_config={"max_depth": 3, "enable_verification": False},
        max_iterations=30,
        token_budget=80000,
        timeout_seconds=1200,
        engine_version="v2",
        engine_mode=EngineMode.STANDARD,
        audit_profile="standard",
        max_concurrency=4,
        status=AgentTaskStatus.COMPLETED,
        current_phase=AgentTaskPhase.REPORTING,
        current_step="审计报告生成完成",
        total_files=total_files,
        indexed_files=total_files,
        analyzed_files=total_files,
        files_with_findings=len({item["file_path"] for item in expected}),
        total_chunks=max(1, total_files * 2),
        slices_total=max(1, len(expected) * 2),
        slices_completed=max(1, len(expected) * 2),
        signals_total=max(len(expected), total_files),
        signals_triaged=max(len(expected), total_files),
        total_iterations=12 + index,
        tool_calls_count=24 + len(expected) * 5,
        tokens_used=18000 + index * 2300 + len(expected) * 4200,
        tokens_prompt=13000 + index * 1500 + len(expected) * 3000,
        tokens_completion=5000 + index * 800 + len(expected) * 1200,
        estimated_cost_usd=0.08 + index * 0.01,
        findings_count=len(expected),
        verified_count=verified_count,
        false_positive_count=0,
        findings_rejected_fp=0,
        critical_count=severity_counts.get("critical", 0),
        high_count=severity_counts.get("high", 0),
        medium_count=severity_counts.get("medium", 0),
        low_count=severity_counts.get("low", 0),
        quality_score=round(quality_score, 1),
        security_score=round(security_score, 1),
        audit_plan={
            "phases": [
                {"name": "索引项目", "description": "建立文件与调用关系索引"},
                {"name": "跨文件分析", "description": "追踪入口点到危险汇点"},
                {"name": "结果复核", "description": "整理结论并生成修复建议"},
            ]
        },
        created_at=started_at,
        started_at=started_at,
        completed_at=completed_at,
    )
    db.add(task)
    await db.flush()

    findings: list[AgentFinding] = []
    for position, item in enumerate(expected):
        verified = position % 2 == 1
        title = (
            f"{VULNERABILITY_TITLES.get(item['vulnerability_type'], '安全问题')}"
            f" · {item.get('symbol_name') or item['file_path']}"
        )
        finding = AgentFinding(
            task_id=task.id,
            vulnerability_type=item["vulnerability_type"],
            severity=item["severity"],
            title=title,
            description=item["description"],
            file_path=item["file_path"],
            line_start=item.get("line_start"),
            line_end=item.get("line_end"),
            function_name=item.get("symbol_name"),
            code_snippet=read_code_excerpt(
                source_dir, item["file_path"], item.get("line_start"), item.get("line_end")
            ),
            status=FindingStatus.VERIFIED if verified else FindingStatus.NEW,
            is_verified=verified,
            verified_at=completed_at if verified else None,
            verification_tier=(
                VerificationTier.LEGACY_VERIFIED if verified else VerificationTier.UNVERIFIED
            ),
            cwe_id=item.get("cwe_id"),
            evidence_chain=[
                {"file": path, "note": "跨文件调用链关联文件"}
                for path in item.get("call_chain_files", [])
            ],
            hard_gate_passed=True,
            critic_verdict=CriticVerdict.ACCEPTED,
            critic_confidence=0.94,
            critic_reasoning="样本清单已确认该数据流可从外部输入到达危险汇点。",
            attack_preconditions="攻击者需要能够访问对应业务入口并控制清单中标注的输入参数。",
            suggestion="按照调用链对用户输入执行白名单校验，并在危险汇点使用参数化或安全 API。",
            references=[
                {
                    "type": "CWE",
                    "id": item.get("cwe_id"),
                    "url": (
                        f"https://cwe.mitre.org/data/definitions/"
                        f"{item['cwe_id'].removeprefix('CWE-')}.html"
                        if item.get("cwe_id")
                        else None
                    ),
                }
            ],
            ai_explanation=item["description"],
            ai_confidence=0.94,
            cvss_score=SEVERITY_SCORES.get(item["severity"], 0.0),
            tags=[item["vulnerability_type"], "golden-v1"],
            created_at=started_at + timedelta(minutes=2),
        )
        finding.fingerprint = finding.generate_fingerprint()
        db.add(finding)
        findings.append(finding)
    await db.flush()

    events = [
        AgentEvent(
            task_id=task.id,
            event_type=AgentEventType.TASK_START,
            message=f"开始审计测试项目：{project.name}",
            sequence=1,
            created_at=started_at,
        ),
        AgentEvent(
            task_id=task.id,
            event_type=AgentEventType.PHASE_START,
            phase=AgentTaskPhase.HUNTING,
            message="进入跨文件安全审计阶段",
            sequence=2,
            created_at=started_at + timedelta(seconds=30),
        ),
    ]
    next_sequence = 3
    for finding in findings:
        events.append(
            AgentEvent(
                task_id=task.id,
                event_type=AgentEventType.FINDING_NEW,
                phase=AgentTaskPhase.HUNTING,
                message=f"发现 {finding.severity} 风险：{finding.title}",
                finding_id=finding.id,
                sequence=next_sequence,
                created_at=started_at + timedelta(minutes=2),
            )
        )
        next_sequence += 1
    events.append(
        AgentEvent(
            task_id=task.id,
            event_type=AgentEventType.TASK_COMPLETE,
            phase=AgentTaskPhase.REPORTING,
            message=f"审计完成，共记录 {len(findings)} 个漏洞发现",
            event_metadata={"findings_count": len(findings), "quality_score": task.quality_score},
            sequence=next_sequence,
            created_at=completed_at,
        )
    )
    db.add_all(events)
    await db.flush()
    return task, findings, True


async def run(owner_email: str | None) -> None:
    cases = load_cases()
    engine = create_async_engine(settings.DATABASE_URL, echo=False)
    session_factory = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    now = datetime.now(UTC)

    try:
        async with session_factory() as db:
            owner = await get_owner(db, owner_email)
            print(f"使用测试数据所有者: {owner.email}")
            created_projects = 0
            created_tasks = 0
            created_findings = 0
            reused_projects = 0

            for index, case in enumerate(cases):
                project, source_dir, created_project = await get_or_create_project(
                    db, owner, case, now, days_ago=index + 1
                )
                _, findings, created_task = await seed_task(
                    db, project, source_dir, case, owner, now, index
                )
                await db.commit()
                created_projects += int(created_project)
                reused_projects += int(not created_project)
                created_tasks += int(created_task)
                created_findings += len(findings) if created_task else 0
                state = "已创建" if created_project else "已复用"
                print(f"  {state}: {project.name} (任务 {len(findings)} 个发现, ZIP 可用)")

            print(
                f"完成: 新建项目 {created_projects} 个，复用项目 {reused_projects} 个，"
                f"新建任务 {created_tasks} 个，新建漏洞发现 {created_findings} 个"
            )
    finally:
        await engine.dispose()


def main() -> None:
    args = parse_args()
    asyncio.run(run(args.owner_email))


if __name__ == "__main__":
    main()
