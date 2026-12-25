"""Ensure generated frontend API types stay in sync with the FastAPI schema."""

import importlib.util
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]


def _load_generator():
    script = REPO_ROOT / "backend" / "scripts" / "export_openapi_types.py"
    spec = importlib.util.spec_from_file_location("export_openapi_types", script)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_generated_api_types_match_openapi_schema():
    from app.main import app

    generator = _load_generator()
    expected = generator.render_types(app.openapi())
    generated = (REPO_ROOT / "frontend/src/shared/api/generated.ts").read_text(encoding="utf-8")
    assert generated == expected
