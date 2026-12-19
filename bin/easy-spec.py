#!/usr/bin/env python3
"""easy-spec.py — build a CellSpec JSON from a markdown task brief.

Brief format (markdown, sections optional):
    # Title
    ## Objective        (required — what the child must build/do)
    ## Acceptance       (bullets — each becomes an acceptance criterion)
    ## Files            (bullets — repo-relative paths to allowlist into the cell)
    ## Facts             (bullets — neutral context facts for the child)

Writes the spec to stdout. The caller is responsible for sanitizing the
brief's wording (or letting easy-rephrase.py do it on retry).
"""
from __future__ import annotations

import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path


def sections(md: str) -> dict[str, list[str]]:
    out: dict[str, list[str]] = {}
    current = "preamble"
    for line in md.splitlines():
        m = re.match(r"^#{1,6}\s+(.*)$", line)
        if m:
            title = m.group(1).strip().lower()
            key = next(
                (k for k in ("objective", "acceptance", "files", "facts") if k in title),
                "other",
            )
            current = key
            out.setdefault(current, [])
            continue
        text = line.strip().lstrip("-* ").strip()
        if text:
            out.setdefault(current, []).append(text)
    return out


def main() -> int:
    if len(sys.argv) != 3:
        print("usage: easy-spec.py <brief.md> <cell-id>", file=sys.stderr)
        return 1
    brief_path, cell_id = Path(sys.argv[1]), sys.argv[2]
    md = brief_path.read_text(encoding="utf-8")
    sec = sections(md)

    objective = " ".join(sec.get("objective") or sec.get("preamble") or [])[:4000]
    if not objective:
        print("brief must contain an Objective section (or a preamble)", file=sys.stderr)
        return 1

    acceptance = [a[:500] for a in sec.get("acceptance", [])][:20] or [
        "The task objective is implemented as described."
    ]

    files = []
    brief_root = brief_path.parent
    for f in sec.get("files", [])[:1000]:
        f = f.split()[0]
        p = Path(f)
        if not p.is_absolute():
            p = brief_root / p
        if not p.exists():
            print(f"warning: allowlisted file not found, skipping: {f}", file=sys.stderr)
            continue
        files.append(
            {
                "kind": "file",
                "path": p.name,
                "classification": "PROJECT_INTERNAL",
                "source": str(p.resolve()),
            }
        )

    facts = [
        {"kind": "fact", "value": v[:1000], "classification": "PUBLIC"}
        for v in sec.get("facts", [])[:20]
    ]

    spec = {
        "id": cell_id,
        "task": {"objective": objective, "acceptanceCriteria": acceptance},
        "context": {"files": files, "facts": facts},
        "policy": {
            "clearance": "LEVEL_0",
            "network": "full",
            "shell": "full",
            "git": "read",
            "filesystem": "cell-only",
        },
        "provenance": {
            "missionId": f"easy-{cell_id}",
            "createdAt": datetime.now(timezone.utc).isoformat(),
        },
    }
    json.dump(spec, sys.stdout, indent=2, ensure_ascii=False)
    print()
    return 0


if __name__ == "__main__":
    sys.exit(main())
