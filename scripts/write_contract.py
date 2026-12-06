"""Write contract/openapi.json from the FastAPI app (docs/02: TypeScript types are generated from
it, never edited by hand). Run: python -m scripts.write_contract [--check]"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "apps" / "api"))

from jaipurtwin.main import app  # noqa: E402

OUT = ROOT / "contract" / "openapi.json"


def contract() -> str:
    return json.dumps(app.openapi(), indent=1, sort_keys=True, ensure_ascii=False) + "\n"


def main() -> int:
    text = contract()
    if "--check" in sys.argv:
        same = OUT.exists() and OUT.read_text(encoding="utf-8") == text
        print("contract/openapi.json is current" if same else "contract/openapi.json is stale")
        return 0 if same else 1
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(text, encoding="utf-8")
    print(f"wrote {OUT.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
