"""JSON and Markdown audit report builders."""

from __future__ import annotations

import re
from datetime import UTC, datetime
from typing import Any

from app.models.agent_task import AgentFinding, AgentTask, CriticVerdict, FindingStatus
from app.services.finding_translation import localize_findings
from app.services.report_locale import ReportLocale
from app.services.report_options import ReportOptions, compact_markdown


def build_json_report(
    task: AgentTask,
    project_name: str,
    findings: list[AgentFinding],
    *,
    locale: str = "zh",
) -> dict[str, Any]:
    """Build structured JSON audit report covering both v2 evidence chains and legacy v1 rows."""
    findings = localize_findings(findings, locale)
    active = [f for f in findings if f.critic_verdict != CriticVerdict.REJECTED_FP]
    rejected = [f for f in findings if f.critic_verdict == CriticVerdict.REJECTED_FP]
    duration = (
        int((task.completed_at - task.started_at).total_seconds())
        if task.completed_at and task.started_at
        else None
    )

    def norm_sev(sev: str | None) -> str:
        return (sev or "").strip().lower()

    return {
        "report_metadata": {
            "task_id": task.id,
            "project_id": task.project_id,
            "project_name": project_name,
            "engine_version": task.engine_version or "v1",
            "engine_mode": task.engine_mode or "standard",
            "audit_profile": task.audit_profile or "standard",
            "analysis_mode": task.analysis_mode or "agent_audit",
            "generated_at": datetime.now(UTC).isoformat(),
            "task_status": task.status,
            "task_note": task.error_message,
            "duration_seconds": duration,
        },
        "summary": {
            "security_score": task.security_score,
            "total_files_analyzed": task.analyzed_files or 0,
            "total_findings": len(active),
            "verified_findings": sum(1 for f in active if f.is_verified),
            "static_confirmed_findings": sum(
                1 for f in active if f.status == FindingStatus.STATIC_CONFIRMED
            ),
            "findings_rejected_fp": len(rejected),
            "slices_total": task.slices_total or 0,
            "slices_completed": task.slices_completed or 0,
            "signals_total": task.signals_total or 0,
            "signals_triaged": task.signals_triaged or 0,
            "severity_distribution": {
                "critical": sum(1 for f in active if norm_sev(f.severity) == "critical"),
                "high": sum(1 for f in active if norm_sev(f.severity) == "high"),
                "medium": sum(1 for f in active if norm_sev(f.severity) == "medium"),
                "low": sum(1 for f in active if norm_sev(f.severity) == "low"),
            },
            "agent_metrics": {
                "total_iterations": task.total_iterations or 0,
                "tool_calls": task.tool_calls_count or 0,
                "tokens_used": task.tokens_used or 0,
                "tokens_prompt": task.tokens_prompt or 0,
                "tokens_completion": task.tokens_completion or 0,
                "tokens_cached": task.tokens_cached or 0,
                "estimated_cost_usd": task.estimated_cost_usd,
            },
        },
        "findings": [
            {
                "id": f.id,
                "title": f.title,
                "severity": f.severity,
                "original_severity": f.original_severity,
                "vulnerability_type": f.vulnerability_type,
                "cwe_id": f.cwe_id,
                "description": f.description,
                "file_path": f.file_path,
                "line_start": f.line_start,
                "line_end": f.line_end,
                "code_snippet": f.code_snippet,
                "status": f.status,
                "is_verified": bool(f.is_verified),
                "verification_tier": f.verification_tier,
                "hard_gate_passed": f.hard_gate_passed,
                "anchor": (f.finding_metadata or {}).get("anchor", {}),
                "critic_verdict": f.critic_verdict,
                "critic_confidence": f.critic_confidence,
                "critic_reasoning": f.critic_reasoning,
                "evidence_chain": f.evidence_chain or [],
                "attack_preconditions": f.attack_preconditions,
                "suggestion": f.suggestion,
                "fix_code": f.fix_code,
            }
            for f in active
        ],
    }


def _markdown_cell(value: object) -> str:
    """Keep values inside a GFM table row without breaking columns or line structure."""
    text = "" if value is None else str(value)
    text = re.sub(r"\s*\r?\n\s*", " ", text).strip()
    return text.replace("\\", "\\\\").replace("|", "\\|")


def _markdown_line(value: object) -> str:
    """Keep headings and metadata labels on a single readable line."""
    return re.sub(r"\s+", " ", "" if value is None else str(value)).strip()


def _markdown_inline_code(value: object, *, in_table: bool = False) -> str:
    """Wrap inline code safely, including values containing pipes or backticks."""
    text = _markdown_line(value)
    if in_table:
        text = text.replace("|", "\\|")
    longest_run = max((len(match.group(0)) for match in re.finditer(r"`+", text)), default=0)
    fence = "`" * max(1, longest_run + 1)
    padding = " " if text.startswith("`") or text.endswith("`") else ""
    return f"{fence}{padding}{text}{padding}{fence}"


def _markdown_code(value: object, language: str = "") -> str:
    """Choose a fence longer than any backtick run in the code sample."""
    code = "" if value is None else str(value)
    longest_run = max((len(match.group(0)) for match in re.finditer(r"`+", code)), default=0)
    fence = "`" * max(3, longest_run + 1)
    return f"{fence}{language}\n{code}\n{fence}"


def _markdown_ratio(value: int, total: int) -> str:
    if total <= 0:
        return f"{value}/{total}"
    return f"{value}/{total} ({round(value * 100 / total)}%)"


def build_markdown_report(
    task: AgentTask,
    project_name: str,
    findings: list[AgentFinding],
    *,
    locale: str = "zh",
    options: ReportOptions | None = None,
) -> str:
    """Build a presentation-friendly Markdown audit report with evidence chains."""
    options = options or ReportOptions()
    t = ReportLocale(locale)
    findings = localize_findings(findings, locale)
    file_scan = getattr(task, "analysis_mode", None) == "file_scan"
    scope = (
        (
            t("指定文件快速扫描", "Selected Files Quick Scan")
            if file_scan
            else t("定向深扫", "Targeted Scan")
        )
        if task.target_files
        else (
            t("全仓快速扫描", "Quick Repository Scan")
            if file_scan
            else t("全仓深扫", "Full Repository Scan")
        )
    )
    active = (
        findings
        if file_scan
        else [f for f in findings if f.critic_verdict != CriticVerdict.REJECTED_FP]
    )
    rejected_count = (
        0
        if file_scan
        else sum(1 for f in findings if f.critic_verdict == CriticVerdict.REJECTED_FP)
    )
    verified_count = sum(1 for f in active if f.is_verified)
    static_count = sum(1 for f in active if f.status == FindingStatus.STATIC_CONFIRMED)
    severity_order = ("critical", "high", "medium", "low")
    severity_counts = {
        severity: sum(1 for finding in active if (finding.severity or "").lower() == severity)
        for severity in severity_order
    }
    other_findings = len(active) - sum(severity_counts.values())
    total = len(active)
    score = (
        f"{task.security_score:g}" if task.security_score is not None else t("未评分", "Not scored")
    )
    generated_at = datetime.now(UTC).strftime("%Y-%m-%d %H:%M UTC")
    engine_mode = task.engine_mode or "standard"
    severity_labels = {
        "critical": t("严重", "Critical"),
        "high": t("高危", "High"),
        "medium": t("中危", "Medium"),
        "low": t("低危", "Low"),
        "info": t("提示", "Info"),
    }
    verdict_labels = {
        CriticVerdict.ACCEPTED: t("接受", "Accepted"),
        CriticVerdict.DOWNGRADED: t("降级", "Downgraded"),
        CriticVerdict.REJECTED_FP: t("已拦截", "Filtered"),
    }

    if total and file_scan:
        conclusion = t(
            "本次快速扫描发现 **{total}** 个代码问题。",
            "This quick scan identified **{total}** code issue(s).",
        ).format(total=total)
    elif total:
        conclusion = t(
            "本次审计识别出 **{total}** 个有效漏洞，其中 **{verified}** 个已动态验证、"
            "**{static}** 个静态确认；复核阶段在候选阶段拦截了 **{rejected}** 个不可复现项。",
            "This audit identified **{total}** active findings, with **{verified}** verified by "
            "dynamic proof and **{static}** statically confirmed; the Critic filtered "
            "**{rejected}** candidates before they became findings.",
        ).format(total=total, verified=verified_count, static=static_count, rejected=rejected_count)
    elif file_scan and (task.slices_completed or 0) == 0 and (task.slices_total or 0) > 0:
        conclusion = t(
            "本次快速扫描未能完成任何文件，请检查任务提示；当前不能据此作出扫描结论。",
            "No files were completed. Check the task note; "
            "the current run does not support a scan conclusion.",
        )
    elif file_scan:
        conclusion = t(
            "本次快速扫描未发现问题。",
            "This quick scan found no issues.",
        )
    elif (task.slices_completed or 0) == 0 and (task.slices_total or 0) > 0:
        conclusion = t(
            "本次审计未能完成任何切片，请检查 Token 预算或任务提示；当前不能据此作出漏洞结论。",
            "No slices were completed. Check the token budget or task note; "
            "the current run does not support a vulnerability conclusion.",
        )
    else:
        conclusion = t(
            "本次审计未发现有效安全漏洞。",
            "No active security findings were identified in this audit.",
        )

    report_title = (
        t("快速扫描报告", "Quick Scan Report")
        if file_scan
        else t("安全审计报告", "Security Audit Report")
    )
    lines = [f"# DEEPAUDIT {report_title} — {_markdown_line(project_name)}"]
    if options.include_metadata:
        lines.extend(
            [
                "",
                f"## {t('报告信息', 'Report Information')}",
                "",
                f"| {t('字段', 'Field')} | {t('内容', 'Value')} |",
                "| --- | --- |",
                f"| {t('任务 ID', 'Task ID')} | {_markdown_inline_code(task.id, in_table=True)} |",
                f"| {t('引擎版本', 'Engine Version')} | {_markdown_inline_code(task.engine_version or 'v1', in_table=True)} |",
                (
                    f"| {t('扫描模式', 'Scan Mode')} | "
                    f"{_markdown_cell(f'{t("快速扫描", "Quick Scan")} / {scope}')} |"
                    if file_scan
                    else f"| {t('审计模式', 'Audit Mode')} | {_markdown_inline_code(f'{engine_mode} / {scope}', in_table=True)} |"
                ),
                f"| {t('任务状态', 'Task Status')} | {_markdown_inline_code(task.status, in_table=True)} |",
                (
                    f"| {t('扫描文件', 'Scanned Files')} | {task.analyzed_files or 0} / {task.total_files or 0} |"
                    if file_scan
                    else f"| {t('分析文件', 'Files Analyzed')} | {task.analyzed_files or 0} / {task.total_files or 0} |"
                ),
                f"| {t('报告生成时间', 'Report Generated')} | {generated_at} |",
            ]
        )
        if task.error_message:
            lines.append(f"| {t('任务提示', 'Task Note')} | {_markdown_cell(task.error_message)} |")

    summary_lines = [
        "",
        f"## {t('执行摘要', 'Execution Summary')}",
        "",
        (
            f"> **{t('扫描摘要', 'Scan Summary')}**: {conclusion}"
            if file_scan
            else f"> **{t('审计结论', 'Audit Conclusion')}**: {conclusion}"
        ),
        "",
        f"| {t('指标', 'Metric')} | {t('结果', 'Result')} |",
        "| --- | --- |",
        (
            f"| {t('扫描评分', 'Scan Score')} | {score} |"
            if file_scan
            else f"| {t('安全评分', 'Security Score')} | {score} |"
        ),
        (
            f"| {t('扫描发现数', 'Scan Findings')} | {total} |"
            if file_scan
            else f"| {t('有效漏洞数', 'Active Findings')} | {total} |"
        ),
    ]
    if not file_scan:
        summary_lines.extend(
            [
                f"| {t('已验证漏洞', 'Verified Findings')} | {_markdown_ratio(verified_count, total)} |",
                f"| {t('静态确认漏洞', 'Statically Confirmed Findings')} | {_markdown_ratio(static_count, total)} |",
                f"| {t('复核拦截项', 'Critic Filtered')} | {rejected_count} |",
                f"| {t('切片覆盖率', 'Slice Coverage')} | {_markdown_ratio(task.slices_completed or 0, task.slices_total or 0)} |",
                f"| {t('SAST 信号处理', 'SAST Signal Triage')} | {_markdown_ratio(task.signals_triaged or 0, task.signals_total or 0)} |",
            ]
        )
    summary_lines.extend(
        [
            "",
            f"## {t('严重程度分布', 'Severity Distribution')}",
            "",
            f"| {t('严重程度', 'Severity')} | {t('数量', 'Count')} |",
            "| --- | ---: |",
            f"| {severity_labels['critical']} | {severity_counts['critical']} |",
            f"| {severity_labels['high']} | {severity_counts['high']} |",
            f"| {severity_labels['medium']} | {severity_counts['medium']} |",
            f"| {severity_labels['low']} | {severity_counts['low']} |",
        ]
    )
    lines.extend(summary_lines)
    if other_findings:
        lines.append(f"| {t('其他', 'Other')} | {other_findings} |")

    if active:
        lines.extend(
            [
                "",
                (
                    f"## {t('问题总览', 'Issues Overview')}"
                    if file_scan
                    else f"## {t('发现总览', 'Findings Overview')}"
                ),
                "",
            ]
        )
        if file_scan:
            lines.extend(
                [
                    f"| # | {t('严重度', 'Severity')} | {t('问题', 'Issue')} | {t('位置', 'Location')} |",
                    "| ---: | --- | --- | --- |",
                ]
            )
        else:
            lines.extend(
                [
                    f"| # | {t('严重度', 'Severity')} | {t('发现', 'Finding')} | {t('主位置', 'Primary Location')} | {t('验证级别', 'Verification Tier')} | {t('复核结论', 'Critic Verdict')} |",
                    "| ---: | --- | --- | --- | --- | --- |",
                ]
            )
        for idx, finding in enumerate(active, start=1):
            severity = (finding.severity or "low").lower()
            severity_label = severity_labels.get(severity, severity.upper())
            location = (
                f"{finding.file_path}:{finding.line_start}"
                if options.include_metadata and finding.file_path and finding.line_start
                else (
                    finding.file_path if options.include_metadata and finding.file_path else "N/A"
                )
            )
            if file_scan:
                lines.append(
                    f"| {idx} | {severity_label} | {_markdown_cell(finding.title)} | "
                    f"{_markdown_inline_code(location, in_table=True)} |"
                )
            else:
                verdict = finding.critic_verdict or "N/A"
                verdict_label = verdict_labels.get(verdict)
                if verdict_label is None:
                    verdict_label = (
                        _markdown_inline_code(verdict, in_table=True)
                        if verdict != "N/A"
                        else verdict
                    )
                lines.append(
                    "| {idx} | {severity} | {title} | {location} | {tier} | {verdict} |".format(
                        idx=idx,
                        severity=severity_label,
                        title=_markdown_cell(finding.title),
                        location=_markdown_inline_code(location, in_table=True),
                        tier=_markdown_inline_code(
                            finding.verification_tier or "unverified", in_table=True
                        ),
                        verdict=verdict_label,
                    )
                )
        lines.append("")

    detail_title = t("问题明细", "Issue Details") if file_scan else t("漏洞明细", "Finding Details")
    lines.extend([f"## {detail_title}", ""])
    if not active:
        lines.append(
            t("本次快速扫描未发现问题。", "No issues were identified in this quick scan.")
            if file_scan
            else t(
                "本次报告没有需要展开的有效漏洞。",
                "No active findings require detail in this report.",
            )
        )
        return "\n".join(lines) + "\n"

    for idx, finding in enumerate(active, start=1):
        if idx > 1:
            lines.extend(["---", ""])
        severity = (finding.severity or "low").lower()
        severity_label = severity_labels.get(severity, severity.upper())
        severity_token = f"[{severity.upper()}]"
        location = (
            f"{finding.file_path}:{finding.line_start}"
            if options.include_metadata and finding.file_path and finding.line_start
            else (finding.file_path if options.include_metadata and finding.file_path else "N/A")
        )
        item_lines = [
            f"### {idx}. {severity_token} {_markdown_line(finding.title)}",
            "",
            f"- **{t('严重程度', 'Severity')}**: {severity_label}",
            f"- **{t('类型 / CWE', 'Type / CWE')}**: "
            f"{_markdown_inline_code(finding.vulnerability_type)}"
            + (f" ({_markdown_inline_code(finding.cwe_id)})" if finding.cwe_id else ""),
            *(
                [f"- **{t('主位置', 'Primary Location')}**: {_markdown_inline_code(location)}"]
                if options.include_metadata
                else []
            ),
        ]
        if not file_scan:
            verdict = finding.critic_verdict or "N/A"
            verdict_label = verdict_labels.get(verdict)
            if verdict_label:
                verdict_display = f"{verdict_label} ({_markdown_inline_code(verdict)})"
            elif verdict != "N/A":
                verdict_display = _markdown_inline_code(verdict)
            else:
                verdict_display = verdict
            item_lines.extend(
                [
                    f"- **{t('验证级别', 'Verification Tier')}**: "
                    f"{_markdown_inline_code(finding.verification_tier or 'unverified')}",
                    f"- **{t('复核结论', 'Critic Verdict')}**: {verdict_display}",
                ]
            )
        lines.extend(item_lines)
        if not file_scan and finding.critic_confidence is not None:
            confidence = max(0.0, min(1.0, finding.critic_confidence))
            lines.append(f"- **{t('复核置信度', 'Critic Confidence')}**: {confidence:.0%}")
        lines.append("")

        if finding.description:
            description_heading = (
                t("问题说明", "Description") if file_scan else t("漏洞说明", "Description")
            )
            lines.extend([f"#### {description_heading}", "", str(finding.description), ""])
        if not file_scan and finding.critic_reasoning:
            lines.extend(
                [
                    f"#### {t('红蓝对抗审查结论', 'Adversarial Review')}",
                    "",
                    str(finding.critic_reasoning),
                    "",
                ]
            )
        chain = [] if file_scan else (finding.evidence_chain or [])
        if chain:
            lines.extend([f"#### {t('跨文件证据链', 'Cross-File Evidence Chain')}", ""])
            for step in chain:
                step_num = step.get("step", "")
                role = _markdown_line(step.get("role", "propagator"))
                spath = (
                    _markdown_line(step.get("file_path", "")) if options.include_metadata else ""
                )
                sline = (
                    _markdown_line(step.get("line_start", "")) if options.include_metadata else ""
                )
                location = f"{spath}:{sline}" if sline else spath
                symbol = (
                    _markdown_inline_code(step["symbol"])
                    if options.include_metadata and step.get("symbol")
                    else ""
                )
                sym = f" · {symbol}" if symbol else ""
                explanation = _markdown_line(step.get("explanation", ""))
                detail = f" — {explanation}" if explanation else ""
                prefix = f"{_markdown_inline_code(location)}{sym}" if location or sym else ""
                lines.append(f"{step_num}. **[{role}]**{(' ' + prefix) if prefix else ''}{detail}")
                if options.include_code_snippets and step.get("code_snippet"):
                    lines.extend(["", _markdown_code(step["code_snippet"]), ""])
            if lines[-1] != "":
                lines.append("")
        elif options.include_code_snippets and finding.code_snippet:
            lines.extend([_markdown_code(finding.code_snippet), ""])
        if options.include_remediation and finding.suggestion:
            lines.extend([f"#### {t('修复建议', 'Remediation')}", "", str(finding.suggestion), ""])
        if options.include_remediation and finding.fix_code:
            lines.extend(
                [
                    f"#### {t('修复补丁', 'Patch')}",
                    "",
                    _markdown_code(finding.fix_code, "diff"),
                    "",
                ]
            )

    markdown = "\n".join(lines).rstrip() + "\n"
    return compact_markdown(markdown) if options.compact else markdown
