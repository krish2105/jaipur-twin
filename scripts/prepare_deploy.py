"""Prepare apps/web/dist for the static host (docs/15_DEPLOY.md): keep only the current scene,
check that no file exceeds 25 MiB and count files against the plan limit. Run after
`npm run build`. Deploys nothing.
Run: python -m scripts.prepare_deploy [--plan free|paid]"""

from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "apps" / "web" / "dist"
MAX_FILE = 25 * 1024 * 1024
FILE_LIMIT = {"free": 20_000, "paid": 100_000}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--plan", choices=list(FILE_LIMIT), default="free")
    args = parser.parse_args()
    if not (DIST / "index.html").exists():
        print("apps/web/dist is missing: run make build first")
        return 1
    current = json.loads((DIST / "scene" / "current.json").read_text())["hash"]
    removed = 0
    for path in (DIST / "scene").iterdir():
        if path.is_dir() and path.name != current:
            shutil.rmtree(path)
            removed += 1
    files = [p for p in DIST.rglob("*") if p.is_file()]
    sizes = [(str(p.relative_to(DIST)), p.stat().st_size) for p in files]
    big = [(name, size) for name, size in sizes if size > MAX_FILE]
    total = sum(p.stat().st_size for p in files)
    report = {
        "scene": current,
        "old_scenes_removed": removed,
        "files": len(files),
        "file_limit": FILE_LIMIT[args.plan],
        "bytes": total,
        "largest": max(sizes, key=lambda x: x[1]),
        "over_25_mib": big,
        "has_snapshot": (DIST / "cache" / "index.json").exists(),
        "has_headers": (DIST / "_headers").exists(),
    }
    print(json.dumps(report, indent=1))
    within = len(files) <= FILE_LIMIT[args.plan]
    ok = not big and within and report["has_snapshot"] and report["has_headers"]
    print("ready to deploy" if ok else "NOT ready to deploy")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
