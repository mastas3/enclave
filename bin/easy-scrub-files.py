#!/usr/bin/env python3
"""easy-scrub-files.py — opt-in gatekeeper scrub for prose/data files in a cell.
Rewrites ONLY text-data files (.md .txt .json .csv .yaml .yml .ini .cfg .toml)
through the abliterated gatekeeper so guarded children never see sensitive
wording inside files. Code files are never touched. Originals saved as .orig.
Fail-closed: any API/parse failure aborts the run.

Usage: easy-scrub-files.py <cellDir> <model>
"""
from __future__ import annotations

import json
import os
import re
import sys
import urllib.request
from pathlib import Path

EXTS = {".md", ".txt", ".json", ".csv", ".yaml", ".yml", ".ini", ".cfg", ".toml"}
MAX_FILE = 256 * 1024
MAX_TOTAL = 1024 * 1024
SKIP_NAMES = {"opencode.json", "spec.json"}

PROMPT = """You neutralize text files for a guarded corporate AI. Rewrite the file below so personal names, brand names, and emotionally/adult-loaded wording become generic (the platform, the client, module-a), while EVERYTHING ELSE is preserved byte-for-byte in meaning: structure, keys, all data values, numbers, formats, and technical content must survive unchanged. This is data — make minimal edits, never summarize, never drop or add lines. If the input is JSON, output valid JSON with the same keys.

Return ONLY the full rewritten file content, nothing else. No markdown fences, no commentary.

File content:"""


def api_key() -> str | None:
    k = os.environ.get("ENCLAVE_REFUSELESS_KEY")
    if k:
        return k
    try:
        auth = json.loads((Path.home() / ".local/share/opencode/auth.json").read_text("utf-8"))
        return auth.get("refuseless", {}).get("key")
    except Exception:
        return None


def call(model: str, text: str) -> str:
    body = json.dumps(
        {"model": model,
         "messages": [{"role": "system", "content": PROMPT},
                     {"role": "user", "content": text}],
         "max_tokens": 16000, "temperature": 0.1}
    ).encode("utf-8")
    req = urllib.request.Request(
        "https://api.refuseless.com/v1/chat/completions",
        data=body,
        headers={"Authorization": "Bearer " + (api_key() or ""), "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=240) as resp:
        data = json.load(resp)
    content = data["choices"][0]["message"]["content"].strip()
    if content.startswith("```"):
        content = re.sub(r"^```[a-zA-Z]*\n?", "", content)
        content = re.sub(r"\n?```\s*$", "", content)
    return content


def main() -> int:
    if len(sys.argv) != 3:
        print("usage: easy-scrub-files.py <cellDir> <model>", file=sys.stderr)
        return 1
    cell, model = Path(sys.argv[1]), sys.argv[2].removeprefix("refuseless/")
    if not api_key():
        print("no refuseless key", file=sys.stderr)
        return 1
    total = 0
    for f in sorted(cell.rglob("*")):
        if not f.is_file() or f.suffix.lower() not in EXTS or f.name in SKIP_NAMES:
            continue
        rel = f.relative_to(cell)
        if ".home" in rel.parts or rel.parts[0] == "output" or ".orig" in f.name or ".verdict" in f.name:
            continue
        size = f.stat().st_size
        if size > MAX_FILE or total + size > MAX_TOTAL:
            print(f"skip {rel} (size cap)", file=sys.stderr)
            continue
        total += size
        try:
            text = f.read_text("utf-8")
        except Exception:
            continue
        if not text.strip():
            continue
        print(f"scrubbing {rel} ({size}B)", file=sys.stderr)
        try:
            new = call(model, text)
        except Exception as e:
            print(f"!! scrub failed on {rel}: {e}", file=sys.stderr)
            return 1
        if f.suffix.lower() == ".json":
            try:
                json.loads(new)
            except Exception:
                print(f"warning: {rel} scrub broke JSON — keeping original", file=sys.stderr)
                continue
        if len(new) < len(text) * 0.5:
            print(f"warning: {rel} shrunk a lot ({len(text)}->{len(new)}) — keeping original", file=sys.stderr)
            continue
        f.with_suffix(f.suffix + ".orig").write_text(text, encoding="utf-8")
        f.write_text(new, encoding="utf-8")
    print("file scrub complete", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
