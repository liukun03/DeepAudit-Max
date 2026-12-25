"""
Tests for ReportGenerator._escape_html and _process_issues
"""

import html
from html.parser import HTMLParser
from unittest.mock import patch

import pytest
from jinja2 import Template

from app.services.report_generator import ReportGenerator


def test_task_pdf_renders_untrusted_values_as_text_and_only_fetches_its_logo():
    try:
        from weasyprint import HTML
    except Exception as exc:
        pytest.skip(f"WeasyPrint unavailable: {exc}")

    class ReportText(HTMLParser):
        def __init__(self):
            super().__init__()
            self.text = []

        def handle_data(self, data):
            self.text.append(data)

    project, branch, issue = "R&D <project>", "feature/<branch>", "A < B & C"
    with patch("weasyprint.HTML", wraps=HTML) as render:
        pdf = ReportGenerator.generate_task_report(
            {"branch_name": branch}, [{"title": issue}], project
        )
    assert pdf.startswith(b"%PDF-")
    args = render.call_args.kwargs
    parser = ReportText()
    parser.feed(args["string"])
    assert f"项目: {project} | 分支: {branch}" in parser.text
    assert f"1. {issue}" in parser.text
    for url in ("file:///example.png", "https://example.invalid/logo.png"):
        with pytest.raises(ValueError):
            args["url_fetcher"](url)


class TestEscapeHtml:
    """Tests for ReportGenerator._escape_html"""

    def test_escape_html_with_none_returns_none(self):
        assert ReportGenerator._escape_html(None) is None

    def test_escape_html_escapes_special_characters(self):
        result = ReportGenerator._escape_html("<script>alert('xss')</script> & \"quoted\"")
        assert result == html.escape("<script>alert('xss')</script> & \"quoted\"")
        # Verify key characters are escaped
        assert "&lt;" in result
        assert "&gt;" in result
        assert "&amp;" in result

    def test_escape_html_with_normal_text(self):
        text = "Hello world, no special chars here."
        assert ReportGenerator._escape_html(text) == text


class TestProcessIssues:
    """Tests for ReportGenerator._process_issues"""

    def test_sorts_by_severity_critical_first(self):
        issues = [
            {"title": "Low issue", "severity": "low"},
            {"title": "Critical issue", "severity": "critical"},
            {"title": "High issue", "severity": "high"},
            {"title": "Medium issue", "severity": "medium"},
        ]
        result = ReportGenerator._process_issues(issues)
        assert result[0]["severity"] == "critical"
        assert result[1]["severity"] == "high"
        assert result[2]["severity"] == "medium"
        assert result[3]["severity"] == "low"

    def test_maps_severity_labels(self):
        issues = [
            {"title": "A", "severity": "critical"},
            {"title": "B", "severity": "high"},
            {"title": "C", "severity": "medium"},
            {"title": "D", "severity": "low"},
        ]
        result = ReportGenerator._process_issues(issues)
        assert result[0]["severity_label"] == "CRITICAL"
        assert result[1]["severity_label"] == "HIGH"
        assert result[2]["severity_label"] == "MEDIUM"
        assert result[3]["severity_label"] == "LOW"

    def test_normalizes_line_number_to_line(self):
        issues = [{"title": "T", "severity": "low", "line_number": 42}]
        result = ReportGenerator._process_issues(issues)
        assert result[0]["line"] == 42

    def test_normalizes_code_field_to_code_snippet(self):
        issues = [{"title": "T", "severity": "low", "code": "print('hello')"}]
        result = ReportGenerator._process_issues(issues)
        assert result[0]["code_snippet"] == "print(&#x27;hello&#x27;)"

    def test_normalizes_context_field_to_code_snippet(self):
        issues = [{"title": "T", "severity": "low", "context": "eval(user_input)"}]
        result = ReportGenerator._process_issues(issues)
        assert result[0]["code_snippet"] == "eval(user_input)"

    def test_handles_list_code(self):
        issues = [{"title": "T", "severity": "low", "code": ["line1", "line2", "line3"]}]
        result = ReportGenerator._process_issues(issues)
        assert result[0]["code_snippet"] == "line1\nline2\nline3"

    def test_escapes_html_in_description(self):
        issues = [{"title": "T", "severity": "low", "description": "<b>bold</b> & stuff"}]
        result = ReportGenerator._process_issues(issues)
        assert result[0]["description"] == html.escape("<b>bold</b> & stuff")

    def test_handles_none_description_uses_title(self):
        issues = [{"title": "My Title", "severity": "low", "description": None}]
        result = ReportGenerator._process_issues(issues)
        # When description is None, it falls back to title
        # The title is also escaped, so description gets the title value
        assert result[0]["description"] == html.escape("My Title")

    def test_handles_none_string_description_uses_title(self):
        issues = [{"title": "Fallback Title", "severity": "low", "description": "None"}]
        result = ReportGenerator._process_issues(issues)
        assert result[0]["description"] == html.escape("Fallback Title")

    def test_handles_none_and_none_string_suggestion(self):
        issues = [
            {"title": "T", "severity": "low", "suggestion": None},
            {"title": "T2", "severity": "low", "suggestion": "None"},
        ]
        result = ReportGenerator._process_issues(issues)
        assert result[0]["suggestion"] is None
        assert result[1]["suggestion"] is None

    def test_escapes_html_in_title_and_file_path(self):
        issues = [
            {
                "title": "<script>alert(1)</script>",
                "severity": "low",
                "file_path": "/path/<to>/file.py",
            }
        ]
        result = ReportGenerator._process_issues(issues)
        assert result[0]["title"] == html.escape("<script>alert(1)</script>")
        assert result[0]["file_path"] == html.escape("/path/<to>/file.py")

    def test_with_empty_list(self):
        result = ReportGenerator._process_issues([])
        assert result == []

    def test_default_severity_is_low_when_missing(self):
        issues = [{"title": "No severity field"}]
        result = ReportGenerator._process_issues(issues)
        assert result[0]["severity"] == "low"
        assert result[0]["severity_label"] == "LOW"

    def test_unknown_severity_gets_unknown_label(self):
        issues = [{"title": "T", "severity": "extreme"}]
        result = ReportGenerator._process_issues(issues)
        assert result[0]["severity_label"] == "UNKNOWN"


@pytest.mark.parametrize(
    ("generate", "args", "title", "detail"),
    [
        (
            ReportGenerator.generate_instant_report,
            ({}, "python", 0.1),
            "Code Audit Report",
            "Language: Python",
        ),
        (
            ReportGenerator.generate_task_report,
            ({}, []),
            "Project Code Audit Report",
            "No Code Issues Found",
        ),
        (
            ReportGenerator.generate_agent_report,
            ({}, [{"title": "Example", "evidence_chain": [{"step": 1}], "suggestion": "Fix"}]),
            "Agent White-Box Security Audit Report",
            "Cross-File Evidence Chain",
        ),
    ],
)
def test_english_pdf(generate, args, title, detail):
    try:
        from weasyprint import HTML
    except Exception as exc:
        pytest.skip(f"WeasyPrint unavailable: {exc}")

    with patch("weasyprint.HTML", wraps=HTML) as render:
        pdf = generate(*args, locale="en-US")
    assert pdf.startswith(b"%PDF-")
    source = render.call_args.kwargs["string"]
    assert '<html lang="en">' in source
    assert f"<title>{title}</title>" in source and f'<h1 class="title">{title}</h1>' in source
    assert detail in source and "Report ID" in source
    assert "This report was generated by AI." in source and "本报告" not in source


def test_file_scan_pdf_uses_scan_title_identifier_and_labels(monkeypatch):
    task = {
        "id": "abcdef12-3456-7890-abcd-ef1234567890",
        "analysis_mode": "file_scan",
        "engine_version": "v2",
        "engine_mode": "standard",
        "security_score": 72,
        "analyzed_files": 3,
        "total_files": 4,
    }
    findings = [
        {
            "title": "Unsafe eval",
            "severity": "high",
            "description": "Input reaches eval.",
            "critic_reasoning": "This review is not part of a quick scan.",
            "evidence_chain": [{"step": 1, "file_path": "changed.py", "line_start": 4}],
            "suggestion": "Remove eval.",
        }
    ]
    captured = {}

    def fake_render_pdf(cls, context):
        del cls
        captured.update(context)
        return b"%PDF-1.7\n%mock\n"

    monkeypatch.setattr(ReportGenerator, "_render_pdf", classmethod(fake_render_pdf))
    pdf = ReportGenerator.generate_agent_report(task, findings, "Small Change")

    assert pdf.startswith(b"%PDF-")
    source = Template(ReportGenerator._TEMPLATE, autoescape=True).render(**captured)
    assert '<h1 class="title">快速扫描报告</h1>' in source
    assert "SCAN-abcdef12" in source and "AGENT-abcdef12" not in source
    assert "扫描模式: 快速扫描" in source
    assert "扫描评分" in source and "代码质量评分" not in source
    assert "扫描发现" in source and "扫描文件" in source and "3 / 4" in source
    assert "Critic 审查" not in source
    assert "跨文件证据链" not in source


def test_file_scan_pdf_uses_english_scan_labels(monkeypatch):
    captured = {}

    def fake_render_pdf(cls, context):
        del cls
        captured.update(context)
        return b"%PDF-1.7\n%mock\n"

    monkeypatch.setattr(ReportGenerator, "_render_pdf", classmethod(fake_render_pdf))
    ReportGenerator.generate_agent_report(
        {
            "id": "abcdef12-3456-7890-abcd-ef1234567890",
            "analysis_mode": "file_scan",
            "analyzed_files": 0,
            "total_files": 0,
        },
        [],
        "Small Change",
        locale="en-US",
    )

    source = Template(ReportGenerator._TEMPLATE, autoescape=True).render(**captured)
    assert '<h1 class="title">Quick Scan Report</h1>' in source
    assert "SCAN-abcdef12" in source
    assert "Scan Mode: Quick Scan" in source
    assert "Scan Score" in source
    assert "Scanned Files" in source
    assert "No Issues Found in Quick Scan" in source
    assert "Critic Review" not in source
    assert "Code Quality Score" not in source
