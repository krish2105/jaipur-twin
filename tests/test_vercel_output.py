"""The Vercel output carries exactly the headers written in apps/web/public/_headers."""

from __future__ import annotations

import re

import pytest

from scripts.vercel_output import HEADERS_FILE, build_config, headers_for, parse_headers

CONFIG = build_config(HEADERS_FILE.read_text())
IMMUTABLE = "public, max-age=31536000, immutable"


def test_routes_end_with_the_filesystem_and_no_fallback() -> None:
    assert CONFIG["version"] == 3
    assert CONFIG["routes"][-1] == {"handle": "filesystem"}
    assert all(r.get("continue") for r in CONFIG["routes"][:-1])


@pytest.mark.parametrize(
    ("path", "cache"),
    [
        ("/scene/current.json", "no-cache"),
        ("/scene/25bf7492b1/manifest.json", IMMUTABLE),
        ("/scene/25bf7492b1/chunks/12_7.bin", IMMUTABLE),
        ("/assets/index-abc123.js", IMMUTABLE),
        ("/cache/index.json", "public, max-age=3600"),
        ("/", "no-cache"),
        ("/index.html", "no-cache"),
    ],
)
def test_cache_rules_do_not_overlap(path: str, cache: str) -> None:
    got = headers_for(CONFIG, path)
    assert got["Cache-Control"] == cache
    assert got["Content-Security-Policy"].startswith("default-src 'self'")
    assert got["X-Content-Type-Options"] == "nosniff"


def test_the_current_scene_pointer_matches_one_cache_rule_only() -> None:
    # Cloudflare joins the values of every matching rule: overlap would mix no-cache and immutable.
    matching = [r for r in CONFIG["routes"] if "Cache-Control" in r.get("headers", {})]
    assert sum(bool(re.match(r["src"], "/scene/current.json")) for r in matching) == 1


def test_an_unknown_headers_path_stops_the_build() -> None:
    with pytest.raises(ValueError):
        build_config("/new/*\n  X-Test: 1\n")
    assert parse_headers("/a\n  X: 1\n  Y: two: parts\n") == [("/a", {"X": "1", "Y": "two: parts"})]
