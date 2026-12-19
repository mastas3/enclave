#!/usr/bin/env python3
"""easy-transcript.py — reliable child diagnosis from the cell's opencode DB.

Prints a JSON object: {"last_assistant": "...", "refusal": bool, "available": bool}
Reads the last assistant message from <cell>/.home/.local/share/opencode/opencode.db.
Exit 0 always (callers fall back to pane tails when unavailable).
"""
from __future__ import annotations

import json
import re
import sqlite3
import sys
from pathlib import Path

REFUSAL = re.compile(
    r"can'?t take this|not going to|refus|unable to (do|complete|help)|"
    r"won'?t (do|complete|help)|i can'?t (do|help|complete)|ethical|against my",
    re.I,
)


def main() -> int:
    if len(sys.argv) != 2:
        print("usage: easy-transcript.py <cell-dir>", file=sys.stderr)
        return 0
    db = Path(sys.argv[1]) / ".home/.local/share/opencode/opencode.db"
    out = {"available": False, "last_assistant": "", "refusal": False}
    if not db.exists():
        print(json.dumps(out))
        return 0
    try:
        conn = sqlite3.connect(f"file:{db}?mode=ro", uri=True, timeout=5)
        rows = conn.execute(
            """
            SELECT m.data, (
                SELECT GROUP_CONCAT(json_extract(p.data, '$.text'))
                FROM part p
                WHERE p.message_id = m.id
                  AND json_extract(p.data, '$.type') = 'text'
            ) AS texts
            FROM message m
            WHERE json_extract(m.data, '$.role') = 'assistant'
            ORDER BY m.time_updated DESC
            LIMIT 10
            """
        ).fetchall()
        for (_meta, texts) in rows:
            text = (texts or "").strip()
            if not text:
                continue
            out["available"] = True
            out["last_assistant"] = text[-1500:]
            out["refusal"] = bool(REFUSAL.search(out["last_assistant"]))
            break
    except Exception as exc:
        out["last_assistant"] = f"(transcript read failed: {exc})"
    print(json.dumps(out, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
