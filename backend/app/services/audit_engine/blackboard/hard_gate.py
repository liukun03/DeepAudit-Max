import re
from collections.abc import Iterable
from dataclasses import dataclass
from difflib import SequenceMatcher
from functools import cached_property
from pathlib import Path
from typing import Any, NamedTuple

from pygments.lexer import Lexer
from pygments.lexers import get_lexer_for_filename
from pygments.lexers.html import HtmlLexer
from pygments.lexers.php import PhpLexer
from pygments.lexers.special import TextLexer
from pygments.token import Comment, String
from pygments.util import ClassNotFound

from ..intelligence.languages import LANGUAGE_BY_SUFFIX, SourceExtractor
from .models import CandidateFinding, EvidenceStep

_TOKEN = re.compile(r"[\w$]+|===|!==|==|!=|<=|>=|=>|->|::|&&|\|\||\.\.\.|[^\s]")
_LAYOUT = {"(", ")", "[", "]", "{", "}", ",", ";", "..."}
_CONFIG_SUFFIXES = {
    ".yml",
    ".yaml",
    ".env",
    ".toml",
    ".json",
    ".ini",
    ".cfg",
    ".conf",
    ".xml",
    ".properties",
}
_Lexeme = tuple[bool, str]
_MAX_ANCHOR_FILES = 24
_MAX_ANCHOR_CANDIDATES = 5


def _lex_lines(text: str, lexer: Lexer) -> list[list[_Lexeme]]:
    """Keep string contents distinct from executable tokens and preserve source line offsets."""
    rows: list[list[_Lexeme]] = [[]]
    for _, kind, value in lexer.get_tokens_unprocessed(text + "\n"):
        comment = (
            kind in Comment and kind not in Comment.Preproc and kind not in Comment.PreprocFile
        )
        for i, fragment in enumerate(value.split("\n")):
            if i:
                rows.append([])
            if not comment and fragment:
                if kind in String:
                    rows[-1].append((True, fragment))
                else:
                    rows[-1].extend((False, token) for token in _TOKEN.findall(fragment))
    return rows


@dataclass
class _Source:
    path: Path
    lines: list[str]
    lexer: Lexer
    tokens: list[list[_Lexeme]]

    @classmethod
    def read(cls, path: Path) -> "_Source":
        text = path.read_text(encoding="utf-8-sig")
        is_vue = path.suffix.lower() == ".vue"
        try:
            lexer = get_lexer_for_filename(path.name.lower() if is_vue else path.name)
            if isinstance(lexer, PhpLexer):
                lexer = PhpLexer(startinline=True)
        except ClassNotFound:
            lexer = HtmlLexer() if is_vue else TextLexer()
        lines = text.removesuffix("\n").split("\n") if text else []
        return cls(path, lines, lexer, _lex_lines(text, lexer))

    def lex_snippet(self, snippet: str):
        yield _lex_lines(snippet, self.lexer)
        if self.path.suffix.lower() == ".vue":
            # Supply the missing context for a bare script statement or template attribute.
            for opening, closing in (("<script>", "</script>"), ("<div", ">")):
                rows = _lex_lines(f"{opening}\n{snippet}\n{closing}", self.lexer)
                yield rows[1 : 2 + snippet.count("\n")]

    @cached_property
    def symbols(self):
        language = LANGUAGE_BY_SUFFIX.get(self.path.suffix.lower())
        if language is None:
            return []
        return (
            SourceExtractor()
            .extract(self.path.name, "\n".join(self.lines).encode(), language)
            .symbols
        )


class _Match(NamedTuple):
    line_start: int
    line_end: int
    code_snippet: str


class _AnchorCandidate(NamedTuple):
    source: "_Source"
    line_start: int
    line_end: int
    code_snippet: str
    method: str


def _match_snippet(snippet: str, source: _Source, start: int, end: int) -> _Match | None:
    if not snippet.strip():
        return None
    for rows in source.lex_snippet(snippet):
        expected = [token for row in rows for token in row]
        if matched := _match_tokens(snippet, source, start, end, expected):
            return matched
    return None


def _match_tokens(
    snippet: str, source: _Source, start: int, end: int, expected: list[_Lexeme]
) -> _Match | None:
    if not any(literal or value not in _LAYOUT for literal, value in expected):
        # An entire comment or delimiter has to be quoted as an actual source line.
        window = source.lines[start:end]
        quoted = [line.strip() for line in snippet.strip().splitlines()]
        for i in range(len(window) - len(quoted) + 1):
            original = window[i : i + len(quoted)]
            if [line.strip() for line in original] == quoted:
                return _Match(start + i + 1, start + i + len(original), "\n".join(original))
        return None
    actual = []
    line_numbers = []
    for number, tokens in enumerate(source.tokens[start:end], start):
        actual.extend(tokens)
        line_numbers.extend([number] * len(tokens))
    blocks = SequenceMatcher(None, expected, actual, autojunk=False).get_matching_blocks()[:-1]
    if not blocks:
        return None
    first, last = blocks[0].b, blocks[-1].b + blocks[-1].size
    matched = sum(block.size for block in blocks)
    if 2 * matched / (len(expected) + last - first) < 0.65:
        return None

    # Punctuation alone can give a fabricated call a high token score. Require
    # agreement on identifiers, literals and operators within the matched span.
    def significant(tokens: list[_Lexeme]) -> list[_Lexeme]:
        return [t for t in tokens if t[0] or t[1] not in _LAYOUT]

    meaningful = significant(expected)
    if not meaningful or meaningful != significant(actual[first:last]):
        return None
    start, end = line_numbers[first], line_numbers[last - 1] + 1
    return _Match(start + 1, end, "\n".join(source.lines[start:end]))


def _has_symbol(symbol: str, source: _Source, start: int, end: int) -> bool:
    bare = re.split(r"::|->|[.#/]", symbol.partition("(")[0])[-1].strip()
    if not re.fullmatch(r"(?:[^\W\d]|\$)[\w$]*", bare):
        return False
    if any((False, bare) in row for row in source.tokens[start - 1 : end]):
        return True
    return any(
        s.name == bare and s.line_start <= start and end <= s.line_end for s in source.symbols
    )


def _is_config_file(path: Path) -> bool:
    name = path.name.lower()
    return (
        path.suffix.lower() in _CONFIG_SUFFIXES
        or name in {"dockerfile", "makefile", "procfile", ".env"}
        or name.startswith((".env.", "dockerfile."))
    )


def _line_matches(snippet: str, source: _Source) -> list[_Match]:
    """Return exact normalized line-sequence matches without tokenizing the file."""
    target = [line.strip() for line in snippet.splitlines() if line.strip()]
    if not target:
        return []
    rows = [
        (number, line.strip()) for number, line in enumerate(source.lines, start=1) if line.strip()
    ]
    if len(rows) < len(target):
        return []
    matches: list[_Match] = []
    for offset in range(len(rows) - len(target) + 1):
        if all(rows[offset + index][1] == target[index] for index in range(len(target))):
            start = rows[offset][0]
            end = rows[offset + len(target) - 1][0]
            matches.append(_Match(start, end, "\n".join(source.lines[start - 1 : end])))
    return matches


def _token_matches(snippet: str, source: _Source) -> list[_Match]:
    """Find an exact token subsequence, ignoring indentation, spacing and comments."""
    source_tokens = [
        (line_number, token)
        for line_number, row in enumerate(source.tokens, start=1)
        for token in row
    ]
    if not source_tokens:
        return []
    matches: list[_Match] = []
    seen: set[tuple[int, int]] = set()
    for rows in source.lex_snippet(snippet):
        expected = [token for row in rows for token in row]
        if not expected or not any(literal or value not in _LAYOUT for literal, value in expected):
            continue
        first = expected[0]
        width = len(expected)
        for offset, (_, token) in enumerate(source_tokens):
            if token != first or offset + width > len(source_tokens):
                continue
            if [item for _, item in source_tokens[offset : offset + width]] != expected:
                continue
            start = source_tokens[offset][0]
            end = source_tokens[offset + width - 1][0]
            if (start, end) in seen:
                continue
            seen.add((start, end))
            matches.append(_Match(start, end, "\n".join(source.lines[start - 1 : end])))
    return matches


def _anchor_candidates(snippet: str, source: _Source) -> list[_AnchorCandidate]:
    """Locate a snippet in one file. Exact lines are preferred; tokens are next."""
    matches = _line_matches(snippet, source)
    method = "file_exact"
    if not matches and not _is_config_file(source.path):
        matches = _token_matches(snippet, source)
        method = "file_token"
    return [
        _AnchorCandidate(source, match.line_start, match.line_end, match.code_snippet, method)
        for match in matches
    ]


class HardGateValidator:
    def __init__(self, project_root: Path):
        self.project_root = Path(project_root).resolve(strict=True)
        if not self.project_root.is_dir():
            raise NotADirectoryError(self.project_root)

    def _relative_path(self, path: Path) -> str:
        return path.relative_to(self.project_root).as_posix()

    def _resolve_path(self, name: str | None) -> Path | None:
        if not name or not name.strip():
            return None
        try:
            path = Path(name.replace("\\", "/"))
            if path.is_relative_to("/workspace") and not path.is_relative_to(self.project_root):
                path = path.relative_to("/workspace")
            resolved = (self.project_root / path).resolve(strict=True)
        except (OSError, ValueError, RuntimeError):
            return None
        if not resolved.is_relative_to(self.project_root) or not resolved.is_file():
            return None
        return resolved

    def _source_for_path(self, path: Path | None, files: dict[Path, "_Source"]) -> "_Source | None":
        if path is None:
            return None
        if path not in files:
            try:
                files[path] = _Source.read(path)
            except (OSError, ValueError, RuntimeError):
                return None
        return files[path]

    @staticmethod
    def _accepts_match(step: EvidenceStep, source: "_Source", matched: _Match) -> bool:
        if _is_config_file(source.path):
            return step.code_snippet.strip() in matched.code_snippet
        if step.symbol is not None and not _has_symbol(
            step.symbol, source, matched.line_start, matched.line_end
        ):
            return False
        return True

    def _match_at(
        self, snippet: str, source: "_Source", line_start: int, line_end: int
    ) -> _Match | None:
        if line_start < 1 or line_end < line_start or line_end > len(source.lines):
            return None
        return _match_snippet(snippet, source, line_start - 1, line_end)

    def _claimed_match(self, step: EvidenceStep, source: "_Source") -> _Match | None:
        if step.line_start is None or step.line_end is None:
            return None
        start = step.line_start - 1
        end = step.line_end
        if 0 <= start < end <= len(source.lines):
            matched = _match_snippet(step.code_snippet, source, start, end)
            if matched is not None and self._accepts_match(step, source, matched):
                return matched
        if _is_config_file(source.path):
            return None
        window_start = max(0, start - 3)
        window_end = min(len(source.lines), end + 3)
        if window_start >= window_end:
            return None
        matched = _match_snippet(step.code_snippet, source, window_start, window_end)
        if matched is not None and self._accepts_match(step, source, matched):
            return matched
        return None

    def _allowed_anchor_paths(self, allowed_files: Iterable[str] | None) -> list[Path]:
        if allowed_files is None:
            return []
        values = list(allowed_files)
        if not values or len(values) > _MAX_ANCHOR_FILES:
            return []
        paths: list[Path] = []
        seen: set[Path] = set()
        for raw in values:
            resolved = self._resolve_path(str(raw))
            if resolved is not None and resolved not in seen:
                seen.add(resolved)
                paths.append(resolved)
        return paths

    @staticmethod
    def _dedupe_candidates(candidates: list[_AnchorCandidate]) -> list[_AnchorCandidate]:
        unique: list[_AnchorCandidate] = []
        seen: set[tuple[Path, int, int]] = set()
        for candidate in candidates:
            key = (candidate.source.path, candidate.line_start, candidate.line_end)
            if key in seen:
                continue
            seen.add(key)
            unique.append(candidate)
        return unique

    @staticmethod
    def _filter_candidates(
        step: EvidenceStep, candidates: list[_AnchorCandidate]
    ) -> list[_AnchorCandidate]:
        if step.symbol is None:
            return candidates
        return [
            candidate
            for candidate in candidates
            if _is_config_file(candidate.source.path)
            or _has_symbol(
                step.symbol,
                candidate.source,
                candidate.line_start,
                candidate.line_end,
            )
        ]

    def _candidate_payloads(self, candidates: list[_AnchorCandidate]) -> list[dict[str, Any]]:
        return [
            {
                "file_path": self._relative_path(candidate.source.path),
                "line_start": candidate.line_start,
                "line_end": candidate.line_end,
                "method": candidate.method,
            }
            for candidate in candidates[:_MAX_ANCHOR_CANDIDATES]
        ]

    def _anchor_step(
        self,
        step: EvidenceStep,
        allowed_paths: list[Path],
        files: dict[Path, "_Source"],
    ) -> None:
        existing = dict(step.anchor or {})
        claimed = {
            "claimed_file_path": existing.get("claimed_file_path", step.file_path),
            "claimed_line_start": existing.get("claimed_line_start", step.line_start),
            "claimed_line_end": existing.get("claimed_line_end", step.line_end),
        }

        claimed_path = self._resolve_path(step.file_path)
        claimed_source = self._source_for_path(claimed_path, files)
        if claimed_source is not None:
            matched = self._claimed_match(step, claimed_source)
            if matched is not None:
                if matched != (step.line_start, step.line_end, step.code_snippet):
                    step.line_start = matched.line_start
                    step.line_end = matched.line_end
                    step.code_snippet = matched.code_snippet
                    step.anchor = {
                        **claimed,
                        "status": "anchored",
                        "method": "local_window",
                        "candidate_count": 1,
                        "candidates": [
                            {
                                "file_path": self._relative_path(claimed_source.path),
                                "line_start": matched.line_start,
                                "line_end": matched.line_end,
                            }
                        ],
                    }
                elif existing.get("status") not in {"anchored", "local_window"}:
                    step.anchor = {**claimed, "status": "unchanged"}
                return

        snippet = (step.code_snippet or "").strip()
        if not snippet:
            step.anchor = {**claimed, "status": "not_found", "reason": "empty_snippet"}
            return

        candidates: list[_AnchorCandidate] = []
        if claimed_source is not None:
            candidates = _anchor_candidates(snippet, claimed_source)
        if not candidates:
            for path in allowed_paths:
                if claimed_path is not None and path == claimed_path:
                    continue
                source = self._source_for_path(path, files)
                if source is None:
                    continue
                for candidate in _anchor_candidates(snippet, source):
                    method = (
                        "cross_file_exact"
                        if candidate.method == "file_exact"
                        else "cross_file_token"
                    )
                    candidates.append(candidate._replace(method=method))
        candidates = self._dedupe_candidates(candidates)
        if not candidates:
            step.anchor = {**claimed, "status": "not_found"}
            return

        filtered = self._filter_candidates(step, candidates)
        if not filtered:
            step.anchor = {
                **claimed,
                "status": "not_found",
                "reason": "symbol_mismatch",
                "candidate_count": len(candidates),
                "candidates": self._candidate_payloads(candidates),
            }
            return
        if len(filtered) != 1:
            step.anchor = {
                **claimed,
                "status": "ambiguous",
                "candidate_count": len(filtered),
                "candidates": self._candidate_payloads(filtered),
            }
            return

        candidate = filtered[0]
        matched = self._match_at(
            snippet, candidate.source, candidate.line_start, candidate.line_end
        )
        if matched is None or not self._accepts_match(step, candidate.source, matched):
            step.anchor = {
                **claimed,
                "status": "not_found",
                "reason": "anchor_validation_failed",
                "candidate_count": 1,
                "candidates": self._candidate_payloads([candidate]),
            }
            return

        step.file_path = self._relative_path(candidate.source.path)
        step.line_start = matched.line_start
        step.line_end = matched.line_end
        step.code_snippet = matched.code_snippet
        step.anchor = {
            **claimed,
            "status": "anchored",
            "method": candidate.method,
            "candidate_count": 1,
            "candidates": self._candidate_payloads([candidate]),
        }

    def _path_key(self, value: str | None) -> str:
        resolved = self._resolve_path(value)
        if resolved is not None:
            return resolved.relative_to(self.project_root).as_posix()
        text = (value or "").replace("\\", "/")
        if text.startswith("/workspace/"):
            text = text[len("/workspace/") :]
        while text.startswith("./"):
            text = text[2:]
        return text.lstrip("/")

    @staticmethod
    def _overlaps(
        first_start: int | None,
        first_end: int | None,
        second_start: int | None,
        second_end: int | None,
    ) -> bool:
        return (
            first_start is not None
            and first_end is not None
            and second_start is not None
            and second_end is not None
            and first_start <= second_end
            and second_start <= first_end
        )

    def _align_primary(self, finding: CandidateFinding, primary_claim: dict[str, Any]) -> None:
        steps = finding.evidence_chain
        if not steps:
            return
        claimed_path = self._path_key(primary_claim.get("claimed_file_path"))
        claimed_start = primary_claim.get("claimed_line_start")
        claimed_end = primary_claim.get("claimed_line_end")

        claimed_matches: list[EvidenceStep] = []
        anchored_matches: list[EvidenceStep] = []
        for step in steps:
            anchor = step.anchor or {}
            step_claim_path = self._path_key(anchor.get("claimed_file_path", step.file_path))
            step_claim_start = anchor.get("claimed_line_start", step.line_start)
            step_claim_end = anchor.get("claimed_line_end", step.line_end)
            if step_claim_path == claimed_path and self._overlaps(
                step_claim_start, step_claim_end, claimed_start, claimed_end
            ):
                claimed_matches.append(step)
            if self._path_key(step.file_path) == claimed_path and self._overlaps(
                step.line_start, step.line_end, claimed_start, claimed_end
            ):
                anchored_matches.append(step)

        candidates = claimed_matches or anchored_matches
        if not candidates:
            candidates = [
                step
                for step in steps
                if self._path_key((step.anchor or {}).get("claimed_file_path", step.file_path))
                == claimed_path
            ]
        if not candidates:
            return
        selected = candidates[-1]
        finding.file_path = selected.file_path
        finding.line_start = selected.line_start
        finding.line_end = selected.line_end

    def _anchor_finding(
        self,
        finding: CandidateFinding,
        allowed_files: Iterable[str] | None,
        files: dict[Path, "_Source"],
    ) -> None:
        existing = dict(finding.anchor or {})
        primary_claim = {
            "claimed_file_path": existing.get("claimed_file_path", finding.file_path),
            "claimed_line_start": existing.get("claimed_line_start", finding.line_start),
            "claimed_line_end": existing.get("claimed_line_end", finding.line_end),
        }
        allowed_paths = self._allowed_anchor_paths(allowed_files)
        for step in finding.evidence_chain:
            self._anchor_step(step, allowed_paths, files)
        self._align_primary(finding, primary_claim)

        statuses = [
            str((step.anchor or {}).get("status", "not_found")) for step in finding.evidence_chain
        ]
        anchored = sum(status == "anchored" for status in statuses)
        unresolved = sum(status in {"ambiguous", "not_found"} for status in statuses)
        if anchored and unresolved:
            status = "partial"
        elif anchored:
            status = "anchored"
        elif unresolved:
            status = "unresolved"
        else:
            status = "unchanged"
        methods = [
            str((step.anchor or {}).get("method"))
            for step in finding.evidence_chain
            if (step.anchor or {}).get("method")
        ]
        finding.anchor = {
            **primary_claim,
            "status": status,
            "anchored_steps": anchored,
            "unresolved_steps": unresolved,
            **({"method": methods[0]} if methods else {}),
        }

    def validate(
        self,
        finding: CandidateFinding,
        *,
        anchor: bool = False,
        allowed_files: Iterable[str] | None = None,
    ) -> tuple[bool, list[str], dict[int, str]]:
        passed, errors, matches = self.validate_aligned(
            finding, anchor=anchor, allowed_files=allowed_files
        )
        return passed, errors, {key: match.code_snippet for key, match in matches.items()}

    def validate_aligned(
        self,
        finding: CandidateFinding,
        *,
        anchor: bool = False,
        allowed_files: Iterable[str] | None = None,
    ) -> tuple[bool, list[str], dict[int, _Match]]:
        errors: list[str] = []
        repairs: dict[int, _Match] = {}
        files: dict[Path, _Source] = {}
        if anchor:
            self._anchor_finding(finding, allowed_files, files)

        def location(name: str | None, start: int | None, end: int | None) -> Path:
            if not name or not name.strip():
                raise ValueError("missing file path")
            path = Path(name.replace("\\", "/"))
            if path.is_relative_to("/workspace") and not path.is_relative_to(self.project_root):
                path = path.relative_to("/workspace")
            resolved = (self.project_root / path).resolve(strict=True)
            if not resolved.is_relative_to(self.project_root) or not resolved.is_file():
                raise ValueError(f"{name!r} is not a project file")
            if resolved not in files:
                files[resolved] = _Source.read(resolved)
            total = len(files[resolved].lines)
            if start is None or end is None or not 1 <= start <= end <= total:
                raise ValueError(f"line range {start}..{end} is outside 1..{total} in {name}")
            return resolved

        primary = None
        try:
            primary = location(finding.file_path, finding.line_start, finding.line_end)
        except (OSError, ValueError, RuntimeError) as exc:
            errors.append(f"Primary location: {exc}")
        if not finding.evidence_chain:
            errors.append("Evidence chain is empty")
        primary_covered = False
        for step in finding.evidence_chain:
            label = f"Step {step.step} ({step.file_path}:{step.line_start})"
            try:
                path = location(step.file_path, step.line_start, step.line_end)
            except (OSError, ValueError, RuntimeError) as exc:
                errors.append(f"{label}: {exc}")
                continue
            source = files[path]
            config = _is_config_file(path)
            start, end = step.line_start - 1, step.line_end
            matched = _match_snippet(step.code_snippet, source, start, end)
            if matched is None and not config:
                matched = _match_snippet(step.code_snippet, source, max(0, start - 3), end + 3)
            if matched is None or (
                config and step.code_snippet.strip() not in matched.code_snippet
            ):
                anchor_info = step.anchor or {}
                if anchor_info.get("status") == "ambiguous":
                    count = anchor_info.get("candidate_count") or len(
                        anchor_info.get("candidates") or []
                    )
                    errors.append(
                        f"{label}: snippet is ambiguous across {count} matching locations"
                    )
                elif anchor_info.get("reason") == "symbol_mismatch":
                    errors.append(
                        f"{label}: snippet exists but symbol {step.symbol!r} does not match"
                    )
                else:
                    errors.append(f"{label}: snippet does not match the cited source")
                continue
            if (
                path == primary
                and finding.line_end is not None
                and finding.line_start is not None
                and matched.line_start <= finding.line_end
                and matched.line_end >= finding.line_start
            ):
                primary_covered = True
            if matched != (step.line_start, step.line_end, step.code_snippet):
                repairs[step.step] = matched
            if (
                not config
                and step.symbol is not None
                and not _has_symbol(step.symbol, source, matched.line_start, matched.line_end)
            ):
                errors.append(
                    f"{label}: symbol {step.symbol!r} does not match the located evidence"
                )
        if primary and finding.evidence_chain and not primary_covered:
            errors.append("Primary location is not covered by an evidence step")
        finding.hard_gate_passed = not errors
        finding.hard_gate_errors = errors.copy()
        return finding.hard_gate_passed, errors, repairs
