#!/usr/bin/env python3
"""Export FastAPI OpenAPI component schemas to TypeScript types.

Usage (from the repository root or backend directory):
    python3 backend/scripts/export_openapi_types.py [output_path]
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path
from typing import Any

BACKEND_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = BACKEND_DIR.parent
DEFAULT_OUTPUT = REPO_ROOT / "frontend" / "src" / "shared" / "api" / "generated.ts"

if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))
if not os.environ.get("SECRET_KEY"):
    os.environ["SECRET_KEY"] = "openapi-export-placeholder-secret-key-32-bytes"


def _ref_name(ref: str) -> str:
    return ref.rsplit("/", 1)[-1]


def _ts_type(schema: dict[str, Any], indent: int = 0) -> str:
    if not schema:
        return "unknown"
    if "$ref" in schema:
        return _ref_name(schema["$ref"])
    if "anyOf" in schema:
        parts = []
        for item in schema["anyOf"]:
            rendered = _ts_type(item, indent)
            if rendered not in parts:
                parts.append(rendered)
        return " | ".join(parts) or "unknown"
    if "oneOf" in schema:
        parts = []
        for item in schema["oneOf"]:
            rendered = _ts_type(item, indent)
            if rendered not in parts:
                parts.append(rendered)
        return " | ".join(parts) or "unknown"
    if "allOf" in schema:
        return " & ".join(_ts_type(item, indent) for item in schema["allOf"])
    if "enum" in schema:
        return " | ".join(json.dumps(value, ensure_ascii=False) for value in schema["enum"])
    if "const" in schema:
        return json.dumps(schema["const"], ensure_ascii=False)
    schema_type = schema.get("type")
    if isinstance(schema_type, list):
        parts = []
        for item in schema_type:
            if item == "null":
                parts.append("null")
            else:
                parts.append(_ts_type({**schema, "type": item}, indent))
        return " | ".join(dict.fromkeys(parts)) or "unknown"
    if schema_type == "string":
        return "string"
    if schema_type in {"integer", "number"}:
        return "number"
    if schema_type == "boolean":
        return "boolean"
    if schema_type == "null":
        return "null"
    if schema_type == "array":
        return f"Array<{_ts_type(schema.get('items') or {}, indent)}>"
    if schema_type == "object" or "properties" in schema or "additionalProperties" in schema:
        properties = schema.get("properties")
        if not properties:
            additional = schema.get("additionalProperties")
            if isinstance(additional, dict):
                return f"Record<string, {_ts_type(additional, indent)}>"
            return "Record<string, unknown>"
        return _object_literal(properties, set(schema.get("required") or []), indent)
    return "unknown"


def _property_name(name: str) -> str:
    if name.isidentifier():
        return name
    return json.dumps(name, ensure_ascii=False)


def _object_lines(properties: dict[str, Any], required: set[str], indent: int) -> list[str]:
    pad = "  " * indent
    lines: list[str] = []
    for name, prop in properties.items():
        optional = "" if name in required else "?"
        description = prop.get("description") if isinstance(prop, dict) else None
        if isinstance(description, str) and description.strip():
            safe = description.strip().replace("*/", "* /").replace("\n", " ")
            lines.append(f"{pad}/** {safe} */")
        lines.append(f"{pad}{_property_name(name)}{optional}: {_ts_type(prop, indent)};")
    return lines


def _object_literal(properties: dict[str, Any], required: set[str], indent: int) -> str:
    lines = ["{", *_object_lines(properties, required, indent + 1), "  " * indent + "}"]
    return "\n".join(lines)


def render_types(schema: dict[str, Any]) -> str:
    schemas = (schema.get("components") or {}).get("schemas") or {}
    header = [
        "/* eslint-disable */",
        "// Auto-generated from backend FastAPI OpenAPI schema.",
        "// Do not edit manually; run: python3 backend/scripts/export_openapi_types.py",
        "",
    ]
    lines = list(header)
    for name in sorted(schemas):
        definition = schemas[name] or {}
        description = definition.get("description")
        if isinstance(description, str) and description.strip():
            safe = description.strip().replace("*/", "* /").replace("\n", " ")
            lines.append(f"/** {safe} */")
        if definition.get("type") == "object" or "properties" in definition:
            required = set(definition.get("required") or [])
            lines.append(f"export interface {name} {{")
            lines.extend(_object_lines(definition.get("properties") or {}, required, 1))
            lines.append("}")
        elif "enum" in definition:
            lines.append(f"export type {name} = {_ts_type(definition)};")
        else:
            lines.append(f"export type {name} = {_ts_type(definition)};")
        lines.append("")
    return "\n".join(lines).rstrip() + "\n"


def main() -> int:
    from app.main import app

    output = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_OUTPUT
    content = render_types(app.openapi())
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(content, encoding="utf-8")
    print(f"Wrote {len(content.splitlines())} lines to {output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
