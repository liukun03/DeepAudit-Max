from pathlib import Path

from app.services.audit_engine.blackboard import (
    CandidateFinding,
    EvidenceStep,
    HardGateValidator,
)


def _finding(
    file_path: str,
    line: int,
    snippet: str,
    *,
    symbol: str | None = None,
) -> CandidateFinding:
    step = EvidenceStep(
        step=1,
        role="sink",
        file_path=file_path,
        line_start=line,
        line_end=line,
        symbol=symbol,
        code_snippet=snippet,
        explanation="Cited sink.",
    )
    return CandidateFinding(
        finding_id="f1",
        author_agent_id="hunter-1",
        title="Anchor test",
        vulnerability_type="code defect",
        severity="high",
        file_path=file_path,
        line_start=line,
        line_end=line,
        symbol_name=symbol,
        evidence_chain=[step],
    )


def test_hard_gate_anchor_relocates_same_file_snippet_by_tokens(tmp_path: Path):
    source = (
        "def handle(request):\n"
        "    first = load(request)\n"
        + "    value = first\n" * 10
        + "    result = compute(first)  # keep this comment\n"
        + "    return result\n"
    )
    (tmp_path / "handler.py").write_text(source)
    finding = _finding("handler.py", 1, "result = compute(first)", symbol="handle")
    gate = HardGateValidator(tmp_path)

    assert not gate.validate(finding)[0]

    passed, errors, _ = gate.validate_aligned(finding, anchor=True)

    assert passed, errors
    step = finding.evidence_chain[0]
    assert step.line_start == 13
    assert step.code_snippet == "    result = compute(first)  # keep this comment"
    assert step.anchor["status"] == "anchored"
    assert step.anchor["method"] == "file_token"
    assert step.anchor["claimed_line_start"] == 1
    assert finding.line_start == 13
    assert finding.anchor["status"] == "anchored"
    restored = CandidateFinding.model_validate(finding.model_dump())
    assert restored.anchor == finding.anchor
    assert restored.evidence_chain[0].anchor == step.anchor


def test_hard_gate_anchor_uses_symbol_to_disambiguate_duplicate_snippets(tmp_path: Path):
    source = "def first():\n    return 1\n" + "\n" * 10 + "def second():\n    return 1\n"
    (tmp_path / "choices.py").write_text(source)
    finding = _finding("choices.py", 8, "return 1", symbol="second")

    passed, errors, _ = HardGateValidator(tmp_path).validate_aligned(finding, anchor=True)

    assert passed, errors
    step = finding.evidence_chain[0]
    assert step.line_start == 14
    assert step.anchor["status"] == "anchored"
    assert step.anchor["method"] == "file_exact"
    assert step.anchor["candidate_count"] == 1


def test_hard_gate_anchor_rejects_ambiguous_duplicate_snippet(tmp_path: Path):
    source = "def first():\n    return 1\n" + "\n" * 10 + "def second():\n    return 1\n"
    (tmp_path / "choices.py").write_text(source)
    finding = _finding("choices.py", 8, "return 1")

    passed, errors, _ = HardGateValidator(tmp_path).validate_aligned(finding, anchor=True)

    assert not passed
    assert any("ambiguous across 2" in error for error in errors)
    step = finding.evidence_chain[0]
    assert step.line_start == 8
    assert step.anchor["status"] == "ambiguous"
    assert step.anchor["candidate_count"] == 2
    assert len(step.anchor["candidates"]) == 2


def test_hard_gate_anchor_relocates_unique_cross_file_match(tmp_path: Path):
    (tmp_path / "a.py").write_text("def entry():\n    pass\n")
    (tmp_path / "b.py").write_text("def sink():\n    danger(user_input)\n")
    finding = _finding("a.py", 1, "danger(user_input)")

    passed, errors, _ = HardGateValidator(tmp_path).validate_aligned(
        finding,
        anchor=True,
        allowed_files=["a.py", "b.py"],
    )

    assert passed, errors
    step = finding.evidence_chain[0]
    assert step.file_path == "b.py"
    assert step.line_start == 2
    assert step.anchor["status"] == "anchored"
    assert step.anchor["method"] == "cross_file_exact"
    assert finding.file_path == "b.py"
    assert finding.line_start == 2
    assert finding.anchor["claimed_file_path"] == "a.py"


def test_hard_gate_anchor_rejects_ambiguous_cross_file_match(tmp_path: Path):
    (tmp_path / "a.py").write_text("def entry():\n    pass\n")
    (tmp_path / "b.py").write_text("danger(user_input)\n")
    (tmp_path / "c.py").write_text("danger(user_input)\n")
    finding = _finding("a.py", 1, "danger(user_input)")

    passed, errors, _ = HardGateValidator(tmp_path).validate_aligned(
        finding,
        anchor=True,
        allowed_files=["a.py", "b.py", "c.py"],
    )

    assert not passed
    assert any("ambiguous across 2" in error for error in errors)
    step = finding.evidence_chain[0]
    assert step.file_path == "a.py"
    assert step.anchor["status"] == "ambiguous"
    assert {item["file_path"] for item in step.anchor["candidates"]} == {"b.py", "c.py"}
