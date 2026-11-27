"""Final output validation per task output format."""

from __future__ import annotations

import csv
import io
import json
from dataclasses import dataclass
from typing import Any

from jsonschema import Draft202012Validator


class OutputValidationError(ValueError):
    pass


@dataclass(frozen=True, slots=True)
class ValidatedOutput:
    format: str
    content: str
    data: Any


def _as_json(value: Any) -> Any:
    if isinstance(value, (dict, list)):
        return value
    if isinstance(value, str):
        text = value.strip()
        if text.startswith("```"):
            text = text.strip("`")
            text = text.split("\n", 1)[1] if "\n" in text else text
        try:
            return json.loads(text)
        except json.JSONDecodeError as exc:
            raise OutputValidationError(f"output is not valid JSON: {exc.msg} at position {exc.pos}") from exc
    raise OutputValidationError("output must be JSON (object or array)")


def validate_output(fmt: str, value: Any, schema: dict[str, Any] | None = None) -> ValidatedOutput:
    if fmt == "text":
        content = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
        if not content.strip():
            raise OutputValidationError("output is empty")
        return ValidatedOutput("text", content, None)

    if fmt in ("json", "structured"):
        data = _as_json(value)
        if not isinstance(data, (dict, list)):
            raise OutputValidationError("output must be a JSON object or array")
        if fmt == "structured":
            validator = Draft202012Validator(schema or {})
            errors = sorted(validator.iter_errors(data), key=lambda e: list(e.path))
            if errors:
                details = "; ".join(f"{'/'.join(map(str, e.path)) or '(root)'}: {e.message}" for e in errors[:5])
                raise OutputValidationError(f"output does not match the schema: {details}")
        return ValidatedOutput(fmt, json.dumps(data, ensure_ascii=False, indent=2), data)

    if fmt == "csv":
        if isinstance(value, list) and value and all(isinstance(r, dict) for r in value):
            buf = io.StringIO()
            writer = csv.DictWriter(buf, fieldnames=list(value[0].keys()), extrasaction="ignore")
            writer.writeheader()
            writer.writerows(value)
            value = buf.getvalue()
        if not isinstance(value, str) or not value.strip():
            raise OutputValidationError("output must be a CSV string with a header row")
        rows = list(csv.reader(io.StringIO(value.strip())))
        if len(rows) < 2:
            raise OutputValidationError("CSV must have a header row and at least one data row")
        width = len(rows[0])
        bad = [i + 1 for i, r in enumerate(rows) if len(r) != width]
        if bad:
            raise OutputValidationError(f"CSV rows {bad[:5]} have a different number of columns than the header")
        data = [dict(zip(rows[0], r, strict=True)) for r in rows[1:]]
        return ValidatedOutput("csv", value.strip() + "\n", data)

    raise OutputValidationError(f"unknown output format '{fmt}'")
