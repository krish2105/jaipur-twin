"""Turn the checked apps/web/dist into Vercel's prebuilt output (Build Output API v3) at
.vercel/output/: the static files plus a config.json whose routes carry the same headers as
apps/web/public/_headers, which stays the one place header values are written (docs/15_DEPLOY.md).
Run after `python -m scripts.prepare_deploy`. Deploys nothing; then run
`npx vercel@68.6.0 deploy --prebuilt --prod --archive=tgz` from the repo root.
Run: python -m scripts.vercel_output"""

from __future__ import annotations

import json
import re
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "apps" / "web" / "dist"
HEADERS_FILE = ROOT / "apps" / "web" / "public" / "_headers"
OUT = ROOT / ".vercel" / "output"

# Hobby limits for a CLI deployment (vercel.com/docs/limits, read 7 Dec 2026).
MAX_FILES = 15_000
MAX_BYTES = 100 * 1024 * 1024

# Each `_headers` path pattern and the anchored regex Vercel matches it with. A pattern missing
# here stops the build, so a new rule cannot be silently dropped.
PATTERNS = {
    "/scene/current.json": r"^/scene/current\.json$",
    "/scene/*/*": r"^/scene/[^/]+/.+$",
    "/assets/*": r"^/assets/.+$",
    "/cache/*": r"^/cache/.+$",
    "/index.html": r"^/(index\.html)?$",
    "/*": r"^/.*$",
}


def parse_headers(text: str) -> list[tuple[str, dict[str, str]]]:
    """Cloudflare `_headers` rules in file order: a path at column 0, indented `Name: value`."""
    rules: list[tuple[str, dict[str, str]]] = []
    for line in text.splitlines():
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        if not line[0].isspace():
            rules.append((line.strip(), {}))
            continue
        if not rules:
            raise ValueError(f"header line before any path: {line!r}")
        name, _, value = line.strip().partition(":")
        rules[-1][1][name.strip()] = value.strip()
    return rules


def routes(rules: list[tuple[str, dict[str, str]]]) -> list[dict]:
    """Header routes that let routing continue, then the filesystem. No fallback to index.html:
    the app has no client-side paths, and a missing scene file must stay a 404."""
    out: list[dict] = []
    for path, headers in rules:
        if path not in PATTERNS:
            raise ValueError(f"no Vercel pattern for _headers path {path!r}")
        out.append({"src": PATTERNS[path], "headers": headers, "continue": True})
    out.append({"handle": "filesystem"})
    return out


def headers_for(config: dict, path: str) -> dict[str, str]:
    """The headers the header routes give one request path (later routes override)."""
    found: dict[str, str] = {}
    for route in config["routes"]:
        if "src" in route and re.match(route["src"], path):
            found.update(route.get("headers", {}))
    return found


def build_config(headers_text: str) -> dict:
    return {"version": 3, "routes": routes(parse_headers(headers_text))}


def main() -> int:
    if not (DIST / "index.html").exists():
        print("apps/web/dist is missing: run make deploy-prep first")
        return 1
    scenes = [p.name for p in (DIST / "scene").iterdir() if p.is_dir()]
    if len(scenes) != 1:
        print(f"dist holds {len(scenes)} scenes: run make deploy-prep first")
        return 1
    config = build_config(HEADERS_FILE.read_text())
    if OUT.exists():
        shutil.rmtree(OUT)
    shutil.copytree(DIST, OUT / "static", ignore=shutil.ignore_patterns("_headers"))
    (OUT / "config.json").write_text(json.dumps(config, indent=1) + "\n")
    files = [p for p in (OUT / "static").rglob("*") if p.is_file()]
    total = sum(p.stat().st_size for p in files)
    report = {
        "output": str(OUT.relative_to(ROOT)),
        "scene": scenes[0],
        "files": len(files),
        "file_limit": MAX_FILES,
        "bytes": total,
        "byte_limit": MAX_BYTES,
        "routes": len(config["routes"]),
    }
    print(json.dumps(report, indent=1))
    ok = len(files) <= MAX_FILES and total <= MAX_BYTES
    print("ready for vercel deploy --prebuilt" if ok else "NOT ready: over a Hobby limit")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
