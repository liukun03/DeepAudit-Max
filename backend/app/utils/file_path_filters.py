"""Shared repository path exclusion rules."""

EXCLUDE_PATTERNS = [
    "node_modules/",
    "vendor/",
    "dist/",
    "build/",
    ".git/",
    "__pycache__/",
    ".pytest_cache/",
    "coverage/",
    ".nyc_output/",
    ".vscode/",
    ".idea/",
    ".vs/",
    "target/",
    "out/",
    "__MACOSX/",
    ".DS_Store",
    "package-lock.json",
    "yarn.lock",
    "pnpm-lock.yaml",
    ".min.js",
    ".min.css",
]


def should_exclude(path: str, exclude_patterns: list[str] | None = None) -> bool:
    """Return whether a repository path should be skipped during scanning."""
    all_patterns = EXCLUDE_PATTERNS + (exclude_patterns or [])
    # Source maps are identified by suffix to avoid matching directory names containing ".mapper".
    return path.endswith(".map") or any(pattern in path for pattern in all_patterns)
