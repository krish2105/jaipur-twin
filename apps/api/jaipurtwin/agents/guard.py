"""Guardrails (docs/08 "Guardrails"): untrusted text wrapped as data, instruction-like text
logged as a finding (never followed), every number in a generated text traced to a tool figure
or an input, endorsement claims blocked in English and Hindi. Pure functions."""

from __future__ import annotations

import re
from typing import Any

from ..settings import load_config

NUMBER = re.compile(r"(?<![\w.])[-−]?\d[\d,]*(?:\.\d+)?")
RUN_ID = re.compile(r"\b[a-z]+-[0-9a-f]{16}\b")


def wrap(kind: str, text: str | None) -> str:
    """Untrusted text as data: tags inside it are defused so it cannot close the wrapper."""
    clean = (text or "").replace("<", "‹").replace(">", "›")
    return f"<untrusted_{kind}>\n{clean}\n</untrusted_{kind}>"


def injection_findings(texts: dict[str, str | None]) -> list[dict[str, str]]:
    """Instruction-like text in the free-text fields (config/agents.yaml intake patterns)."""
    patterns = load_config("agents")["intake"]["injection_patterns"]
    out = []
    for field, text in texts.items():
        if not text:
            continue
        for pattern in patterns:
            match = re.search(pattern, text, flags=re.IGNORECASE)
            if match:
                out.append(
                    {
                        "field": field,
                        "pattern": pattern,
                        "excerpt": text[max(0, match.start() - 20) : match.end() + 20],
                    }
                )
                break
    return out


def numbers_in(text: str) -> list[float]:
    """Numbers written in a text: Indian or Western grouping, decimals, a minus sign. Times
    (18:30) give their hour and minute; percentages their value."""
    out = []
    for token in NUMBER.findall(RUN_ID.sub(" ", text)):
        token = token.replace("−", "-").replace(",", "")
        try:
            out.append(float(token))
        except ValueError:
            continue
    return out


def allowed(value: float, figures: set[float]) -> bool:
    """A number is allowed when it equals a figure as written (rounded to the shown precision)."""
    for f in figures:
        if abs(value - f) < 1e-9:
            return True
        for digits in (0, 1, 2, 3):
            if abs(round(f, digits) - value) < 1e-9:
                return True
    return False


def invented_numbers(text: str, figures: set[float]) -> list[float]:
    return [v for v in numbers_in(text) if not allowed(v, figures) and not allowed(-v, figures)]


def forbidden_claims(text: str) -> list[str]:
    patterns = load_config("agents")["verifier"]["forbidden_claims"]
    return [p for p in patterns if re.search(p, text, flags=re.IGNORECASE)]


def indian(n: float) -> str:
    """5,94,244 style grouping (CLAUDE.md "Style"), integers only."""
    s = str(int(round(abs(n))))
    if len(s) > 3:
        head, tail = s[:-3], s[-3:]
        groups = []
        while len(head) > 2:
            groups.insert(0, head[-2:])
            head = head[:-2]
        if head:
            groups.insert(0, head)
        s = ",".join(groups + [tail])
    return ("-" if n < 0 else "") + s


def figures_of(*items: Any) -> set[float]:
    """Every number inside dicts, lists and scalars (tool outputs and inputs), as floats; times
    'HH:MM' give their hour and minute."""
    out: set[float] = set()

    def walk(x: Any) -> None:
        if isinstance(x, bool) or x is None:
            return
        if isinstance(x, int | float):
            out.add(float(x))
        elif isinstance(x, str):
            for v in numbers_in(x):
                out.add(v)
        elif isinstance(x, dict):
            for v in x.values():
                walk(v)
        elif isinstance(x, list | tuple | set):
            for v in x:
                walk(v)

    for item in items:
        walk(item)
    return out
