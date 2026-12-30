"""Self-contained, escaped HTML audit report renderer built from the canonical JSON report."""

from __future__ import annotations

from html import escape
from typing import Any

from app.models.agent_task import AgentFinding, AgentTask, FindingStatus
from app.services.report_locale import ReportLocale
from app.services.report_options import ReportOptions, apply_json_report_options

from .reports import build_json_report

_STYLE = """
body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Noto Sans CJK SC",sans-serif;
margin:0 auto;max-width:1100px;padding:32px;color:#1f2937;background:#fff;line-height:1.55}
h1,h2,h3,h4{line-height:1.25;margin:1.2em 0 .5em}
h1{border-bottom:2px solid #111827;padding-bottom:.3em}
h2{border-bottom:1px solid #d1d5db;padding-bottom:.2em;margin-top:2em}
table{border-collapse:collapse;width:100%;margin:1em 0;font-size:14px}
th,td{border:1px solid #d1d5db;padding:7px 9px;text-align:left;vertical-align:top}
th{background:#f3f4f6}
code,pre{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
code{background:#f3f4f6;padding:1px 4px;border-radius:3px}
pre{background:#f9fafb;border:1px solid #e5e7eb;padding:12px;overflow:auto;white-space:pre-wrap}
.severity-critical{color:#991b1b;font-weight:700}.severity-high{color:#c2410c;font-weight:700}
.severity-medium{color:#a16207;font-weight:700}.severity-low{color:#1d4ed8;font-weight:700}
.muted{color:#6b7280}.badge{display:inline-block;padding:2px 8px;border-radius:999px;
background:#eef2ff;color:#3730a3;font-size:12px;margin-right:6px}
@media print{body{padding:0;max-width:none} h2{page-break-after:avoid} pre{white-space:pre-wrap}}
"""


def _cell(value: Any) -> str:
    return escape("" if value is None else str(value), quote=True)


def _code(value: Any) -> str:
    return f"<pre><code>{_cell(value)}</code></pre>"


def _kv_table(rows: list[tuple[str, Any]]) -> str:
    return (
        "<table><tbody>"
        + "".join(
            f"<tr><th>{_cell(label)}</th><td>{_cell(value)}</td></tr>" for label, value in rows
        )
        + "</tbody></table>"
    )


def build_html_report(
    task: AgentTask,
    project_name: str,
    findings: list[AgentFinding],
    *,
    locale: str = "zh",
    options: ReportOptions | None = None,
) -> str:
    """Render an escaped HTML report using the same report document and options as JSON."""
    options = options or ReportOptions()
    document = apply_json_report_options(
        build_json_report(task, project_name, findings, locale=locale), options
    )
    t = ReportLocale(locale)
    metadata = document.get("report_metadata") or {}
    summary = document.get("summary") or {}
    items = document.get("findings") or []
    file_scan = metadata.get("analysis_mode") == "file_scan"
    title = (
        t("快速扫描报告", "Quick Scan Report")
        if file_scan
        else t("安全审计报告", "Security Audit Report")
    )
    project = metadata.get("project_name") or project_name
    severity_labels = {
        "critical": t("严重", "Critical"),
        "high": t("高危", "High"),
        "medium": t("中危", "Medium"),
        "low": t("低危", "Low"),
        "info": t("提示", "Info"),
    }
    parts: list[str] = [
        "<!DOCTYPE html>",
        f'<html lang="{_cell(t.lang)}"><head><meta charset="utf-8">',
        f"<title>DEEPAUDIT {escape(title)} — {escape(str(project or ''))}</title>",
        f"<style>{_STYLE}</style></head><body>",
        f"<h1>DEEPAUDIT {escape(title)} — {escape(str(project or ''))}</h1>",
    ]

    if metadata:
        file_scope = (
            t("指定文件快速扫描", "Selected Files Quick Scan")
            if task.target_files
            else t("全仓快速扫描", "Quick Repository Scan")
        )
        analyzed_files = summary.get("total_files_analyzed", 0)
        total_files = task.total_files or 0
        rows = [
            (t("项目", "Project"), project),
            (t("任务 ID", "Task ID"), metadata.get("task_id")),
            (
                t("引擎版本", "Engine Version"),
                metadata.get("engine_version") or "v1",
            ),
            *(
                [(t("扫描模式", "Scan Mode"), f"{t('快速扫描', 'Quick Scan')} / {file_scope}")]
                if file_scan
                else [
                    (
                        t("审计模式", "Audit Mode"),
                        f"{metadata.get('engine_mode') or 'standard'} / {metadata.get('audit_profile') or 'standard'}",
                    )
                ]
            ),
            (t("任务状态", "Task Status"), metadata.get("task_status")),
            (
                (t("扫描文件", "Scanned Files"), f"{analyzed_files} / {total_files}")
                if file_scan
                else (t("分析文件", "Files Analyzed"), analyzed_files)
            ),
            (t("报告生成时间", "Report Generated"), metadata.get("generated_at")),
        ]
        if metadata.get("task_note"):
            rows.append((t("任务提示", "Task Note"), metadata.get("task_note")))
        parts.append(f"<h2>{_cell(t('报告信息', 'Report Information'))}</h2>")
        parts.append(_kv_table(rows))

    score = summary.get("security_score")
    score_text = f"{score:g}" if isinstance(score, (int, float)) else t("未评分", "Not scored")
    active_count = len(items)
    verified = sum(1 for item in items if item.get("is_verified"))
    static_confirmed = sum(
        1 for item in items if item.get("status") == FindingStatus.STATIC_CONFIRMED
    )
    parts.append(f"<h2>{_cell(t('执行摘要', 'Execution Summary'))}</h2>")
    if file_scan:
        summary_rows = [
            (t("扫描评分", "Scan Score"), score_text),
            (t("扫描发现数", "Scan Findings"), active_count),
            (
                t("扫描文件", "Scanned Files"),
                f"{summary.get('total_files_analyzed', 0)} / {task.total_files or 0}",
            ),
        ]
    else:
        summary_rows = [
            (t("安全评分", "Security Score"), score_text),
            (t("有效漏洞数", "Active Findings"), summary.get("total_findings", active_count)),
            (t("已验证漏洞", "Verified Findings"), verified),
            (t("静态确认漏洞", "Statically Confirmed Findings"), static_confirmed),
            (t("复核拦截项", "Critic Filtered"), summary.get("findings_rejected_fp", 0)),
            (
                t("切片覆盖率", "Slice Coverage"),
                f"{summary.get('slices_completed', 0)}/{summary.get('slices_total', 0)}",
            ),
            (
                t("SAST 信号处理", "SAST Signal Triage"),
                f"{summary.get('signals_triaged', 0)}/{summary.get('signals_total', 0)}",
            ),
        ]
    parts.append(_kv_table(summary_rows))

    severity_distribution = summary.get("severity_distribution") or {}
    if severity_distribution:
        parts.append(f"<h2>{_cell(t('严重程度分布', 'Severity Distribution'))}</h2>")
        parts.append(
            _kv_table(
                [
                    (severity_labels.get(level, level.title()), severity_distribution.get(level, 0))
                    for level in ("critical", "high", "medium", "low")
                ]
            )
        )

    if items:
        parts.append(
            f"<h2>{_cell(t('问题总览', 'Issues Overview') if file_scan else t('发现总览', 'Findings Overview'))}</h2>"
        )
        columns = (
            (
                "#",
                t("严重度", "Severity"),
                t("问题", "Issue"),
                t("位置", "Location"),
            )
            if file_scan
            else (
                "#",
                t("严重度", "Severity"),
                t("发现", "Finding"),
                t("主位置", "Primary Location"),
                t("验证级别", "Verification Tier"),
                t("复核结论", "Critic Verdict"),
            )
        )
        parts.append(
            "<table><thead><tr>"
            + "".join(f"<th>{_cell(label)}</th>" for label in columns)
            + "</tr></thead><tbody>"
        )
        for index, item in enumerate(items, 1):
            severity = str(item.get("severity") or "low").lower()
            location = (
                f"{item.get('file_path')}:{item.get('line_start')}"
                if item.get("file_path") and item.get("line_start")
                else (item.get("file_path") or "N/A")
            )
            if file_scan:
                parts.append(
                    "<tr>"
                    f"<td>{index}</td>"
                    f'<td class="severity-{escape(severity)}">{_cell(severity_labels.get(severity, severity.upper()))}</td>'
                    f"<td>{_cell(item.get('title'))}</td>"
                    f"<td><code>{_cell(location)}</code></td>"
                    "</tr>"
                )
            else:
                parts.append(
                    "<tr>"
                    f"<td>{index}</td>"
                    f'<td class="severity-{escape(severity)}">{_cell(severity_labels.get(severity, severity.upper()))}</td>'
                    f"<td>{_cell(item.get('title'))}</td>"
                    f"<td><code>{_cell(location)}</code></td>"
                    f"<td>{_cell(item.get('verification_tier') or 'unverified')}</td>"
                    f"<td>{_cell(item.get('critic_verdict') or 'N/A')}</td>"
                    "</tr>"
                )
        parts.append("</tbody></table>")

    parts.append(
        f"<h2>{_cell(t('问题明细', 'Issue Details') if file_scan else t('漏洞明细', 'Finding Details'))}</h2>"
    )
    if not items:
        parts.append(
            f'<p class="muted">{_cell(t("本次快速扫描未发现问题。", "No issues were identified in this quick scan.") if file_scan else t("本次报告没有需要展开的有效漏洞。", "No active findings require detail in this report."))}</p>'
        )
    for index, item in enumerate(items, 1):
        severity = str(item.get("severity") or "low").lower()
        severity_label = severity_labels.get(severity, severity.upper())
        parts.append(
            f'<h3>{index}. <span class="severity-{escape(severity)}">[{escape(severity_label)}]</span> '
            f"{_cell(item.get('title'))}</h3>"
        )
        facts: list[tuple[str, Any]] = [
            (t("严重程度", "Severity"), severity_label),
            (
                t("类型 / CWE", "Type / CWE"),
                (item.get("vulnerability_type") or "—")
                + (f" ({item.get('cwe_id')})" if item.get("cwe_id") else ""),
            ),
        ]
        if file_scan:
            if item.get("file_path"):
                location = (
                    f"{item.get('file_path')}:{item.get('line_start')}"
                    if item.get("line_start")
                    else item.get("file_path")
                )
                facts.append((t("位置", "Location"), location))
            parts.append(_kv_table(facts))
        else:
            facts.extend(
                [
                    (
                        t("验证级别", "Verification Tier"),
                        item.get("verification_tier") or "unverified",
                    ),
                    (t("复核结论", "Critic Verdict"), item.get("critic_verdict") or "N/A"),
                ]
            )
            if item.get("critic_confidence") is not None:
                confidence = max(0.0, min(1.0, float(item["critic_confidence"])))
                facts.append((t("复核置信度", "Critic Confidence"), f"{confidence:.0%}"))
            if item.get("file_path"):
                location = (
                    f"{item.get('file_path')}:{item.get('line_start')}"
                    if item.get("line_start")
                    else item.get("file_path")
                )
                facts.insert(2, (t("主位置", "Primary Location"), location))
            parts.append(_kv_table(facts))

        if item.get("description"):
            parts.append(
                f"<h4>{_cell(t('问题说明', 'Description') if file_scan else t('漏洞说明', 'Description'))}</h4><p>{_cell(item.get('description'))}</p>"
            )
        if not file_scan and item.get("critic_reasoning"):
            parts.append(
                f"<h4>{_cell(t('红蓝对抗审查结论', 'Adversarial Review'))}</h4>"
                f"<p>{_cell(item.get('critic_reasoning'))}</p>"
            )
        chain = [] if file_scan else (item.get("evidence_chain") or [])
        if chain:
            parts.append(f"<h4>{_cell(t('跨文件证据链', 'Cross-File Evidence Chain'))}</h4><ol>")
            for step in chain:
                if not isinstance(step, dict):
                    continue
                location = step.get("file_path") or ""
                if location and step.get("line_start"):
                    location = f"{location}:{step.get('line_start')}"
                symbol = f" · {step.get('symbol')}" if step.get("symbol") else ""
                explanation = step.get("explanation") or ""
                title_line = " — ".join(
                    part
                    for part in (
                        f"[{step.get('role') or 'propagator'}] {location}{symbol}".strip(),
                        str(explanation),
                    )
                    if part
                )
                parts.append(f"<li>{_cell(title_line)}")
                if step.get("code_snippet"):
                    parts.append(_code(step.get("code_snippet")))
                parts.append("</li>")
            parts.append("</ol>")
        elif item.get("code_snippet"):
            parts.append(_code(item.get("code_snippet")))
        if item.get("suggestion"):
            parts.append(
                f"<h4>{_cell(t('修复建议', 'Remediation'))}</h4><p>{_cell(item.get('suggestion'))}</p>"
            )
        if item.get("fix_code"):
            parts.append(f"<h4>{_cell(t('修复补丁', 'Patch'))}</h4>{_code(item.get('fix_code'))}")

    parts.append("</body></html>")
    return "\n".join(parts) + "\n"
