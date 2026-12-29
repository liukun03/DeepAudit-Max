import json
from pathlib import Path

from eval.vulngym import (
    _parser,
    evaluate_engine,
    finding_to_vulngym,
    group_snapshots,
    load_entries,
    materialize_snapshot,
    select_entries,
)


def _entry(entry_id, report_id, repo, commit, file, line, *, category="XSS", verify=1):
    return {
        "entry_id": entry_id,
        "report_id": report_id,
        "repo_url": repo,
        "commit": commit,
        "entry_point": {"file": file, "line": line},
        "critical_operation": {"file": file, "line": line + 10},
        "vuln_category_l1": category,
        "vuln_category_l2": category,
        "vuln_title": f"{category} issue",
        "verify": verify,
    }


def test_load_select_and_group_vulngym_entries(tmp_path):
    rows = [
        _entry("entry-1", "GHSA-AAA", "https://github.com/acme/app", "a" * 40, "api.py", 10),
        _entry("entry-2", "GHSA-BBB", "https://github.com/acme/app", "a" * 40, "web.ts", 20),
        _entry("entry-3", "GHSA-CCC", "https://github.com/other/app", "b" * 40, "main.go", 30, verify=0),
    ]
    data = tmp_path / "data"
    data.mkdir()
    (data / "entries.jsonl").write_text("\n".join(json.dumps(row) for row in rows), encoding="utf-8")
    loaded = load_entries(tmp_path)
    assert [row["entry_id"] for row in loaded] == ["entry-1", "entry-2"]
    selected = select_entries(loaded, languages=["python"])
    assert [row["entry_id"] for row in selected] == ["entry-1"]
    selected = select_entries(loaded, advisory_ids=["ghsa-bbb"])
    assert [row["entry_id"] for row in selected] == ["entry-2"]
    cases = group_snapshots(loaded)
    assert len(cases) == 1
    assert cases[0].case_id == "acme-app-aaaaaaaaaaaa"
    assert [row["entry_id"] for row in cases[0].entries] == ["entry-1", "entry-2"]


def test_finding_projection_uses_explicit_source_and_primary_sink():
    finding = {
        "finding_id": "F-1",
        "title": "SQL injection",
        "vulnerability_type": "SQL Injection",
        "cwe_id": "CWE-89",
        "severity": "high",
        "file_path": "repo/db.py",
        "line_start": 42,
        "critic_verdict": "accepted",
        "verification_status": "confirmed",
        "verification_tier": "tier_a_poc",
        "evidence_chain": [
            {"role": "source", "file_path": "repo/api.py", "line_start": 10, "symbol": "handler"},
            {"role": "propagator", "file_path": "repo/service.py", "line_start": 20},
            {"role": "sink", "file_path": "repo/db.py", "line_start": 40},
        ],
    }
    projected = finding_to_vulngym(
        finding, repo_url="https://github.com/acme/app", commit="a" * 40
    )
    assert projected["entry_point"] == {"file": "repo/api.py", "line": 10}
    assert projected["critical_operation"] == {"file": "repo/db.py", "line": 42}
    assert projected["finding_id"] == "F-1"
    assert projected["trace"][0]["role"] == "source"
    assert projected["trace"][-1]["role"] == "sink"


def test_finding_projection_falls_back_without_evidence():
    finding = {"finding_id": "F-2", "file_path": "app.py", "line_start": 7}
    projected = finding_to_vulngym(
        finding, repo_url="https://github.com/acme/app", commit="a" * 40
    )
    assert projected["entry_point"] == {"file": "app.py", "line": 7}
    assert projected["critical_operation"] == {"file": "app.py", "line": 7}
    assert projected["trace"] == []


def test_evaluate_engine_runs_official_evaluator_and_match_rate(tmp_path):
    examples = tmp_path / "examples"
    examples.mkdir()
    (examples / "evaluate.py").write_text(
        "def evaluate(entries, findings, tolerance):\n"
        "    detail = [{'index': i, 'matched_entry_ids': ['entry-1'] if i == 0 else []} "
        "for i in range(len(findings))]\n"
        "    return {'findings': detail, 'recall': {'advisory_level': {'numerator': 1, 'denominator': 1, 'value': 1.0}, 'entry_level': {'numerator': 1, 'denominator': 1, 'value': 1.0}}}\n",
        encoding="utf-8",
    )
    findings = [
        {"finding_id": "hit", "verification_status": "confirmed"},
        {"finding_id": "unmatched", "verification_status": "unverified"},
    ]
    result = evaluate_engine([], findings, vulngym_dir=tmp_path, tolerance=5)
    assert result["overall"] == {
        "findings": 2,
        "matched_findings": 1,
        "unmatched_findings": 1,
        "match_rate": 0.5,
        "confirmed_findings": 1,
        "matched_confirmed_findings": 1,
    }
    assert result["official"]["recall"]["entry_level"]["value"] == 1.0


def test_materialize_snapshot_rejects_non_github_urls(tmp_path):
    try:
        materialize_snapshot("https://example.com/acme/app", "a" * 40, tmp_path)
    except ValueError as exc:
        assert "github.com" in str(exc)
    else:
        raise AssertionError("non-GitHub URL should be rejected")


def test_cli_maps_snapshot_flag_to_runtime_attribute():
    args = _parser().parse_args(
        [
            "--vulngym",
            "/tmp/vulngym",
            "--snapshots",
            "/tmp/snapshots",
            "--results-dir",
            "/tmp/results",
            "--llm-profile-id",
            "profile",
            "--user-id",
            "user",
        ]
    )
    assert args.snapshots == Path("/tmp/snapshots")
    assert args.results_dir == Path("/tmp/results")
