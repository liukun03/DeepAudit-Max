from __future__ import annotations

from app.models.agent_task import (
    AgentFinding,
    AgentTask,
    CriticVerdict,
    VerificationTier,
)
from app.services.audit_engine.persistence import build_json_report, build_markdown_report
from app.services.audit_engine.report_html import build_html_report
from app.services.report_options import ReportOptions, apply_json_report_options


def _task(**overrides) -> AgentTask:
    values = {
        "id": "task-report",
        "engine_version": "v2",
        "engine_mode": "standard",
        "status": "completed",
        "analyzed_files": 4,
        "total_files": 5,
        "slices_completed": 4,
        "slices_total": 4,
        "signals_triaged": 9,
        "signals_total": 10,
        "security_score": 72.5,
        "target_files": None,
        "error_message": None,
    }
    values.update(overrides)
    return AgentTask(**values)


def _finding(**overrides) -> AgentFinding:
    values = {
        "id": "finding-report",
        "task_id": "task-report",
        "vulnerability_type": "sql_injection",
        "severity": "high",
        "title": "SQL injection",
        "description": None,
        "file_path": "src/api.py",
        "line_start": 12,
        "is_verified": False,
        "verification_tier": VerificationTier.UNVERIFIED,
        "critic_verdict": CriticVerdict.ACCEPTED,
        "critic_confidence": None,
        "critic_reasoning": None,
        "evidence_chain": None,
        "code_snippet": None,
        "suggestion": None,
        "fix_code": None,
    }
    values.update(overrides)
    return AgentFinding(**values)


def test_markdown_report_has_readable_structure_and_escaped_cells():
    task = _task(error_message="Token 预算\n不足 | 请重试")
    findings = [
        _finding(
            id="f1",
            title="SQL | 注入\n风险",
            file_path="src/api|user.py",
            line_start=12,
            is_verified=True,
            critic_verdict=CriticVerdict.ACCEPTED,
            critic_confidence=0.86,
            vulnerability_type="sql_injection",
            cwe_id="CWE-89",
            verification_tier=VerificationTier.TIER_A_POC,
            description="用户输入直接拼接 SQL。",
            critic_reasoning="攻击者可以控制查询条件。",
            evidence_chain=[
                {
                    "step": 1,
                    "role": "source",
                    "file_path": "src/api.py",
                    "line_start": 8,
                    "symbol": "req.query",
                    "explanation": "请求值进入查询\n第二行内容",
                    "code_snippet": "const q = '```';\nrun(q)",
                }
            ],
            suggestion="使用参数化查询。",
            fix_code="```diff\n- query(raw)\n+ query('?', [raw])\n```",
        ),
        _finding(
            id="f2",
            severity="critical",
            title="被拦截的候选",
            critic_verdict=CriticVerdict.REJECTED_FP,
            is_verified=True,
        ),
        _finding(
            id="f3",
            severity="medium",
            title="缓存键缺失",
            file_path="src/cache.py",
            line_start=20,
            critic_verdict=CriticVerdict.DOWNGRADED,
            verification_tier=VerificationTier.TIER_C_STATIC,
            status="static_confirmed",
        ),
    ]

    markdown = build_markdown_report(task, "示例 | 项目\n仓库", findings)

    assert markdown.startswith("# DEEPAUDIT 安全审计报告 — 示例 | 项目 仓库\n")
    sections = (
        "## 报告信息",
        "## 执行摘要",
        "## 严重程度分布",
        "## 发现总览",
        "## 漏洞明细",
    )
    positions = [markdown.index(section) for section in sections]
    assert positions == sorted(positions)

    assert "| 任务提示 | Token 预算 不足 \\| 请重试 |" in markdown
    assert "| 有效漏洞数 | 2 |" in markdown
    assert "| 已验证漏洞 | 1/2 (50%) |" in markdown
    assert "| 静态确认漏洞 | 1/2 (50%) |" in markdown
    assert "| 复核拦截项 | 1 |" in markdown
    assert "| 切片覆盖率 | 4/4 (100%) |" in markdown
    assert "| SAST 信号处理 | 9/10 (90%) |" in markdown
    assert "| 高危 | 1 |" in markdown
    assert "| 中危 | 1 |" in markdown
    assert "| 1 | 高危 | SQL \\| 注入 风险 | `src/api\\|user.py:12` |" in markdown
    assert "被拦截的候选" not in markdown

    assert "### 1. [HIGH] SQL | 注入 风险" in markdown
    assert "- **复核结论**: 接受 (`accepted`)" in markdown
    assert "- **复核置信度**: 86%" in markdown
    assert "1. **[source]** `src/api.py:8` · `req.query` — 请求值进入查询 第二行内容" in markdown
    assert "\n````\nconst q = '```';\nrun(q)\n````\n" in markdown
    assert "\n````diff\n```diff\n- query(raw)\n+ query('?', [raw])\n```\n````\n" in markdown
    assert "降级 (`downgraded`)" in markdown


def test_markdown_report_uses_english_labels():
    markdown = build_markdown_report(
        _task(security_score=91),
        "Payments API",
        [
            _finding(
                title="Session validation bypass",
                file_path="src/auth.py",
                line_start=9,
                is_verified=True,
                verification_tier=VerificationTier.TIER_B_SCRIPT,
                description="A forged session reaches protected data.",
                suggestion="Validate the signature and expiry before reading claims.",
            )
        ],
        locale="en-US",
    )

    assert markdown.startswith("# DEEPAUDIT Security Audit Report — Payments API\n")
    for heading in (
        "## Report Information",
        "## Execution Summary",
        "## Severity Distribution",
        "## Findings Overview",
        "## Finding Details",
    ):
        assert heading in markdown
    assert "| Active Findings | 1 |" in markdown
    assert "| Verified Findings | 1/1 (100%) |" in markdown
    assert "| Critic Filtered | 0 |" in markdown
    assert "### 1. [HIGH] Session validation bypass" in markdown
    assert "- **Critic Verdict**: Accepted (`accepted`)" in markdown
    assert "#### Remediation" in markdown
    assert "报告信息" not in markdown
    assert "漏洞明细" not in markdown


def test_file_scan_markdown_report_uses_scan_language_without_agent_review():
    markdown = build_markdown_report(
        _task(
            analysis_mode="file_scan",
            analyzed_files=2,
            total_files=3,
            slices_completed=2,
            slices_total=3,
        ),
        "Small Change",
        [
            _finding(
                title="Unsafe eval",
                description="User input reaches eval.",
                suggestion="Replace eval with an allowlisted parser.",
                critic_verdict=None,
                verification_tier=VerificationTier.UNVERIFIED,
                is_verified=False,
            )
        ],
    )

    assert markdown.startswith("# DEEPAUDIT 快速扫描报告 — Small Change\n")
    assert "| 扫描模式 | 快速扫描 / 全仓快速扫描 |" in markdown
    assert "| 扫描文件 | 2 / 3 |" in markdown
    assert "| 扫描发现数 | 1 |" in markdown
    assert "本次快速扫描发现 **1** 个代码问题。" in markdown
    assert "## 问题总览" in markdown
    assert "| # | 严重度 | 问题 | 位置 |" in markdown
    assert "## 问题明细" in markdown
    assert "Replace eval with an allowlisted parser." in markdown
    for forbidden in (
        "Critic",
        "验证级别",
        "切片覆盖率",
        "SAST 信号处理",
        "审计结论",
        "漏洞明细",
        "跨文件证据链",
    ):
        assert forbidden not in markdown


def test_file_scan_markdown_report_uses_english_scan_labels():
    markdown = build_markdown_report(
        _task(analysis_mode="file_scan", analyzed_files=2, total_files=3),
        "Payments API",
        [
            _finding(
                title="Unsafe eval",
                critic_verdict=None,
                suggestion="Replace eval with a safe parser.",
            )
        ],
        locale="en-US",
    )

    assert markdown.startswith("# DEEPAUDIT Quick Scan Report — Payments API\n")
    assert "| Scan Mode | Quick Scan / Quick Repository Scan |" in markdown
    assert "| Scanned Files | 2 / 3 |" in markdown
    assert "| Scan Findings | 1 |" in markdown
    assert "## Issues Overview" in markdown
    assert "## Issue Details" in markdown
    assert "Remediation" in markdown
    for forbidden in (
        "Critic Verdict",
        "Critic Filtered",
        "Critic Confidence",
        "Verification Tier",
        "Slice Coverage",
        "SAST Signal Triage",
        "Cross-File Evidence Chain",
    ):
        assert forbidden not in markdown
    assert "快速扫描" not in markdown


def test_markdown_report_keeps_complete_structure_without_active_findings():
    markdown = build_markdown_report(
        _task(
            slices_completed=0,
            slices_total=4,
            security_score=50,
        ),
        "Empty Repository",
        [
            _finding(
                title="Rejected candidate",
                critic_verdict=CriticVerdict.REJECTED_FP,
                is_verified=True,
            )
        ],
    )

    for heading in (
        "## 报告信息",
        "## 执行摘要",
        "## 严重程度分布",
        "## 漏洞明细",
    ):
        assert heading in markdown
    assert "## 发现总览" not in markdown
    assert "本次审计未能完成任何切片" in markdown
    assert "| 有效漏洞数 | 0 |" in markdown
    assert "| 复核拦截项 | 1 |" in markdown
    assert "本次报告没有需要展开的有效漏洞。" in markdown
    assert "Rejected candidate" not in markdown


def test_markdown_report_handles_pipes_and_backticks_in_inline_code():
    finding = _finding(
        title="Unsafe query",
        file_path="src/api`user|v2.py",
        line_start=12,
        vulnerability_type="sql`injection|raw",
        cwe_id="CWE-89",
        verification_tier="tier_a`poc|raw",
        evidence_chain=[
            {
                "step": 1,
                "role": "source",
                "file_path": "src\\flow|run.ts",
                "line_start": 8,
                "symbol": "request`value|raw",
                "explanation": "路径 \\ 含 | 管道\n第二行",
            }
        ],
    )

    markdown = build_markdown_report(_task(), "Example", [finding])

    assert (
        "| 1 | 高危 | Unsafe query | ``src/api`user\\|v2.py:12`` | ``tier_a`poc\\|raw`` | 接受 |"
    ) in markdown
    assert "- **类型 / CWE**: ``sql`injection|raw`` (`CWE-89`)" in markdown
    assert "- **主位置**: ``src/api`user|v2.py:12``" in markdown
    assert (
        "1. **[source]** `src\\flow|run.ts:8` · ``request`value|raw`` — 路径 \\ 含 | 管道 第二行"
    ) in markdown


def test_json_report_preserves_task_note_metadata():
    task = _task(error_message="Token 预算\n不足 | 请重试")
    report = build_json_report(task, "Example", [])

    assert report["report_metadata"]["task_note"] == "Token 预算\n不足 | 请重试"
    assert report["report_metadata"]["project_name"] == "Example"

    report_without_note = build_json_report(_task(error_message=None), "Example", [])
    assert report_without_note["report_metadata"]["task_note"] is None


def test_json_report_exposes_anchor_metadata():
    anchor = {
        "status": "anchored",
        "method": "file_exact",
        "claimed_file_path": "src/api.py",
        "claimed_line_start": 2,
        "claimed_line_end": 2,
    }
    finding = _finding(finding_metadata={"anchor": anchor})

    report = build_json_report(_task(), "Example", [finding])

    assert report["findings"][0]["anchor"] == anchor


def test_markdown_and_json_report_options_apply_consistently():
    finding = _finding(
        title="SQL injection",
        file_path="src/api.py",
        line_start=12,
        description="Detailed explanation.",
        suggestion="Use parameterized queries.",
        fix_code="- query(raw)\n+ query('?')",
        code_snippet="query(raw)",
        evidence_chain=[
            {
                "step": 1,
                "role": "source",
                "file_path": "src/api.py",
                "line_start": 8,
                "symbol": "req.query",
                "explanation": "Input enters handler.",
                "code_snippet": "raw = request.args['q']",
            }
        ],
    )
    task = _task(error_message="Task note")
    options = ReportOptions(
        include_code_snippets=False,
        include_remediation=False,
        include_metadata=False,
        compact=True,
    )
    markdown = build_markdown_report(task, "Project", [finding], options=options)
    assert "## 报告信息" not in markdown
    assert "任务 ID" not in markdown
    assert "- **主位置**" not in markdown
    assert "修复建议" not in markdown
    assert "修复补丁" not in markdown
    assert "query(raw)" not in markdown.split("漏洞说明")[1]
    assert "raw = request.args" not in markdown
    assert "\n\n\n" not in markdown

    document = apply_json_report_options(build_json_report(task, "Project", [finding]), options)
    assert "report_metadata" not in document
    assert set(document["summary"]) <= {
        "security_score",
        "total_findings",
        "verified_findings",
        "findings_rejected_fp",
        "slices_total",
        "slices_completed",
        "signals_total",
        "signals_triaged",
        "severity_distribution",
    }
    payload = document["findings"][0]
    for field in ("id", "file_path", "line_start", "suggestion", "fix_code", "code_snippet"):
        assert field not in payload
    assert "code_snippet" not in payload["evidence_chain"][0]
    assert "file_path" not in payload["evidence_chain"][0]
    assert payload["evidence_chain"][0]["explanation"] == "Input enters handler."


def test_html_report_escapes_untrusted_values_and_applies_options():
    finding = _finding(
        title="<script>alert(1)</script> & injection",
        description="Body <b>bold</b> & <img src=x onerror=alert(1)>",
        file_path="src/<unsafe>.py",
        line_start=7,
        suggestion="<script>fix()</script>",
        fix_code="<script>patch()</script>",
        code_snippet="<script>snippet()</script>",
        evidence_chain=[
            {
                "step": 1,
                "role": "source",
                "file_path": "src/<unsafe>.py",
                "line_start": 3,
                "symbol": "req<query>",
                "explanation": "explain <b>it</b>",
                "code_snippet": "<script>chain()</script>",
            }
        ],
    )
    html = build_html_report(_task(error_message="<script>note</script>"), "Proj <x>", [finding])
    assert html.startswith("<!DOCTYPE html>")
    assert "<script" not in html and "<img" not in html
    assert "&lt;script&gt;alert(1)&lt;/script&gt;" in html
    assert "&lt;b&gt;bold&lt;/b&gt;" in html
    assert "Proj &lt;x&gt;" in html

    filtered = build_html_report(
        _task(),
        "Proj",
        [finding],
        options=ReportOptions(
            include_code_snippets=False,
            include_remediation=False,
            include_metadata=False,
        ),
    )
    assert "报告信息" not in filtered
    assert "修复建议" not in filtered
    assert "snippet()" not in filtered
    assert "chain()" not in filtered
    assert "fix()" not in filtered


def test_file_scan_html_report_uses_scan_language_without_agent_review():
    html = build_html_report(
        _task(analysis_mode="file_scan", analyzed_files=2, total_files=3),
        "Small Change",
        [
            _finding(
                critic_verdict=None,
                verification_tier=VerificationTier.UNVERIFIED,
                is_verified=False,
            )
        ],
    )

    assert "<h1>DEEPAUDIT 快速扫描报告 — Small Change</h1>" in html
    assert "扫描模式" in html and "快速扫描 / 全仓快速扫描" in html
    assert "扫描文件" in html and "2 / 3" in html
    assert "扫描发现数" in html
    assert "问题总览" in html and "问题明细" in html
    for forbidden in (
        "Critic",
        "验证级别",
        "切片覆盖率",
        "SAST 信号处理",
        "漏洞明细",
        "跨文件证据链",
    ):
        assert forbidden not in html
