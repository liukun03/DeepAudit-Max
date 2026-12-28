"""Report export filenames include subject, timestamp and language."""

from datetime import UTC, datetime

from app.services.report_naming import (
    build_report_filename,
    content_disposition,
    normalize_report_locale,
    report_extension,
    sanitize_filename_subject,
)


def test_report_filename_contains_subject_time_language_and_extension():
    filename = build_report_filename(
        subject="Demo Security Repo",
        locale="zh-CN",
        extension="markdown",
        moment=datetime(2026, 12, 28, 15, 30, 45, tzinfo=UTC),
    )
    assert filename.name == "Demo_Security_Repo_20261228-153045_zh-CN.md"
    assert filename.ascii_name == "Demo_Security_Repo_20261228-153045_zh-CN.md"
    assert filename.content_disposition() == (
        'attachment; filename="Demo_Security_Repo_20261228-153045_zh-CN.md"'
    )


def test_non_ascii_subject_uses_rfc5987_header_with_ascii_fallback():
    filename = build_report_filename(
        subject="电商平台后端",
        locale="en-US",
        extension="pdf",
        moment=datetime(2026, 12, 28, 1, 2, 3, tzinfo=UTC),
    )
    assert filename.name == "电商平台后端_20261228-010203_en-US.pdf"
    assert filename.ascii_name == "audit-report_20261228-010203_en-US.pdf"
    disposition = filename.content_disposition()
    assert disposition.startswith('attachment; filename="audit-report_20261228-010203_en-US.pdf"')
    assert "filename*=UTF-8''" in disposition


def test_subject_is_sanitized_and_locale_and_extension_are_normalized():
    assert sanitize_filename_subject('a/b:c*d?"e<f>g|h') == "a_b_c_d_e_f_g_h"
    assert sanitize_filename_subject("   ") == "audit-report"
    assert sanitize_filename_subject("x" * 200).__len__() == 80
    assert normalize_report_locale("en") == "en-US"
    assert normalize_report_locale("zh") == "zh-CN"
    assert normalize_report_locale(None) == "zh-CN"
    assert report_extension("markdown") == "md"
    assert report_extension(".JSON") == "json"
    assert content_disposition("report.md") == 'attachment; filename="report.md"'
