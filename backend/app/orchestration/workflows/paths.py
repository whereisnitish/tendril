"""Path lookup (`$.a.b.0.c`), input mappings and edge conditions for workflows."""

from __future__ import annotations

import json
from typing import Any

MISSING = object()


def lookup(subject: Any, path: str) -> Any:
    """Resolve `$.x.y.0` against nested dicts/lists. Returns MISSING if absent."""
    if not path.startswith("$"):
        return MISSING
    current = subject
    for part in [p for p in path[1:].split(".") if p]:
        if isinstance(current, dict) and part in current:
            current = current[part]
        elif isinstance(current, list) and part.isdigit() and int(part) < len(current):
            current = current[int(part)]
        else:
            return MISSING
    return current


def resolve_inputs(mapping: dict[str, Any], run_input: dict[str, Any], results: dict[str, Any]) -> dict[str, Any]:
    """Map structured upstream data into a node's task inputs.

    `$.input.*` reads the run input; `$.nodes.<key>.output.*` / `.status` read an
    upstream node result. Anything else is used literally. Missing paths are omitted.
    """
    context = {"input": run_input, "nodes": results}
    out: dict[str, Any] = {}
    for var, source in mapping.items():
        if isinstance(source, str) and source.startswith("$."):
            value = lookup(context, source)
            if value is MISSING:
                continue
            out[var] = value
        else:
            out[var] = source
    return out


def as_input_value(value: Any) -> str:
    return value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, default=str)


def _num(v: Any) -> float | None:
    if isinstance(v, bool):
        return None
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def evaluate(condition: dict[str, Any], result: dict[str, Any]) -> bool:
    """Evaluate a conditional edge against the source node's result {status, output}."""
    actual = lookup(result, condition["path"])
    op, expected = condition["op"], condition.get("value")
    if op == "exists":
        return actual is not MISSING and actual is not None
    if op == "not_exists":
        return actual is MISSING or actual is None
    if actual is MISSING:
        return False
    if op == "eq":
        return actual == expected
    if op == "ne":
        return actual != expected
    if op == "contains":
        if isinstance(actual, (str, list)):
            return expected in actual
        if isinstance(actual, dict):
            return expected in actual
        return False
    a, b = _num(actual), _num(expected)
    if a is None or b is None:
        return False
    return {"gt": a > b, "gte": a >= b, "lt": a < b, "lte": a <= b}.get(op, False)
