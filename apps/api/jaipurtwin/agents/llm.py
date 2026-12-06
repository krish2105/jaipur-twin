"""The one model interface (CLAUDE.md "LLM"). Modes:

- DEMO_MODE=offline (default): replay a recorded answer from data/demo_cache/llm/ if one exists
  for exactly this prompt, else return None so the caller uses its code policy. No network.
- DEMO_MODE=live: call Claude (model from LLM_MODEL, default in config/agents.yaml) with a JSON
  schema as structured output; RECORD_AGENTS=1 writes each answer to data/demo_cache/llm/.

The model only proposes, routes and words; every answer is validated by the caller and numbers
are never taken from it. Untrusted text reaches the model only wrapped as data (guard.wrap).
"""

from __future__ import annotations

import hashlib
import json
import os
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from ..settings import data_dir, load_config


def cache_dir() -> Path:
    return data_dir() / "demo_cache" / "llm"


def prompt_key(agent: str, system: str, user: str, schema: dict[str, Any]) -> str:
    body = json.dumps(
        {"agent": agent, "system": system, "user": user, "schema": schema},
        sort_keys=True,
        ensure_ascii=False,
    )
    return hashlib.sha256(body.encode()).hexdigest()[:20]


@dataclass
class LLMCall:
    agent: str
    source: str  # "replay", "live", "policy" (no model answer), "error"
    ms: float
    ok: bool


@dataclass
class LLM:
    """Counts its calls for the budget; `fake` lets tests inject answers (agent -> answer)."""

    mode: str = field(
        default_factory=lambda: os.environ.get("DEMO_MODE", "offline").strip().lower()
    )
    record: bool = field(default_factory=lambda: os.environ.get("RECORD_AGENTS") == "1")
    fake: dict[str, Any] | None = None
    calls: list[LLMCall] = field(default_factory=list)
    _client: Any = None

    @property
    def model(self) -> str:
        cfg = load_config("agents")["llm"]
        return os.environ.get(cfg["model_env"]) or cfg["model_default"]

    def structured(
        self, agent: str, system: str, user: str, schema: dict[str, Any]
    ) -> dict[str, Any] | None:
        """A JSON object matching `schema`, or None (the caller then uses its code policy)."""
        started = time.perf_counter()
        if self.fake is not None:
            answer = self.fake.get(agent)
            self.calls.append(
                LLMCall(
                    agent,
                    "fake" if answer is not None else "policy",
                    (time.perf_counter() - started) * 1000,
                    answer is not None,
                )
            )
            return answer
        key = prompt_key(agent, system, user, schema)
        path = cache_dir() / agent / f"{key}.json"
        if self.mode != "live":
            answer = json.loads(path.read_text(encoding="utf-8")) if path.exists() else None
            self.calls.append(
                LLMCall(
                    agent,
                    "replay" if answer is not None else "policy",
                    (time.perf_counter() - started) * 1000,
                    answer is not None,
                )
            )
            return answer
        try:
            answer = self._live(system, user, schema)
        except Exception as error:  # noqa: BLE001 - any failure falls back to the code policy
            self.calls.append(
                LLMCall(
                    agent,
                    f"error: {type(error).__name__}",
                    (time.perf_counter() - started) * 1000,
                    False,
                )
            )
            return None
        self.calls.append(
            LLMCall(agent, "live", (time.perf_counter() - started) * 1000, answer is not None)
        )
        if answer is not None and self.record:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps(answer, ensure_ascii=False, indent=1), encoding="utf-8")
        return answer

    def _live(self, system: str, user: str, schema: dict[str, Any]) -> dict[str, Any] | None:
        import anthropic

        cfg = load_config("agents")["llm"]
        if self._client is None:
            self._client = anthropic.Anthropic(timeout=float(cfg["timeout_s"]), max_retries=1)
        response = self._client.beta.messages.create(
            model=self.model,
            max_tokens=int(cfg["max_output_tokens"]),
            system=system,
            messages=[{"role": "user", "content": user}],
            output_config={
                "effort": cfg.get("effort", "low"),
                "format": {"type": "json_schema", "schema": schema},
            },
            betas=["server-side-fallback-2026-07-01"],
            fallbacks=cfg.get("refusal_fallbacks", "default"),
        )
        if response.stop_reason in ("refusal", "max_tokens"):
            return None
        text = next((b.text for b in response.content if b.type == "text"), None)
        return json.loads(text) if text else None

    @property
    def used(self) -> int:
        """Model calls that count against the budget (live or replayed answers)."""
        return sum(
            1
            for c in self.calls
            if c.source in ("live", "replay", "fake") or c.source.startswith("error")
        )
