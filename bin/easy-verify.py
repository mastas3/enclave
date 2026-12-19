#!/usr/bin/env python3
"""easy-verify.py — acceptance-criteria verification for an enclave mission.

Usage: easy-verify.py <brief.md> <output-dir> [model]

Two layers:
1. Deterministic: every "output/<file>" referenced in the Acceptance
   section must exist and be non-empty.
2. Model judge (OpenRouter, cheap): given the acceptance criteria and a
   digest of the artifacts, decide completeness and list what is missing.

Prints {"complete": bool, "deterministic_missing": [...], "model_missing": [...]}
Exit 0 when complete, 10 when incomplete, 1 on usage error.
"""
from __future__ import annotations

import json
import re
import sys
import urllib.request
from pathlib import Path

FILE_REF = re.compile(r"output/[A-Za-z0-9._\-/]+")


def sections(md: str) -> dict[str, list[str]]:
    out: dict[str, list[str]] = {}
    current = "preamble"
    for line in md.splitlines():
        m = re.match(r"^#{1,6}\s+(.*)$", line)
        if m:
            title = m.group(1).strip().lower()
            current = next(
                (k for k in ("objective", "acceptance", "files", "facts") if k in title),
                "other",
            )
            out.setdefault(current, [])
            continue
        text = line.strip().lstrip("-* ").strip()
        if text:
            out.setdefault(current, []).append(text)
    return out


def api_key() -> str | None:
    try:
        auth = json.loads(
            (Path.home() / ".local/share/opencode/auth.json").read_text("utf-8")
        )
        return auth.get("openrouter", {}).get("key") or next(
            (v.get("key") for v in auth.values() if isinstance(v, dict) and v.get("key")),
            None,
        )
    except Exception:
        return None


def main() -> int:
    if len(sys.argv) < 3:
        print("usage: easy-verify.py <brief.md> <output-dir> [model]", file=sys.stderr)
        return 1
    brief = Path(sys.argv[1]).read_text(encoding="utf-8")
    outdir = Path(sys.argv[2])
    model = (sys.argv[3] if len(sys.argv) > 3 else "deepseek/deepseek-v4.1-flash").removeprefix("openrouter/")
    sec = sections(brief)
    criteria = sec.get("acceptance") or ["The objective is implemented as described."]

    det_missing = []
    det_refs = 0
    for c in criteria:
        for ref in FILE_REF.findall(c):
            det_refs += 1
            p = outdir / ref.split("/", 1)[1]
            if not p.is_file() or p.stat().st_size == 0:
                det_missing.append(ref)

    listing = []
    for p in sorted(outdir.rglob("*")):
        if p.is_file() and "__pycache__" not in str(p):
            head = ""
            if p.stat().st_size < 200_000 and p.suffix in (".py", ".md", ".json", ".txt", ".sh", ".ts", ".js"):
                try:
                    head = p.read_text(encoding="utf-8", errors="replace")[:400]
                except Exception:
                    head = ""
            listing.append({"file": p.name, "bytes": p.stat().st_size, "head": head[:200]})

    if not listing:
        det_missing.append("output/ (no artifacts)")

    model_missing: list[str] = []
    key = api_key()
    if key:
        body = json.dumps(
            {
                "model": model,
                "messages": [
                    {
                        "role": "system",
                        "content": (
                            "You judge whether engineering artifacts satisfy acceptance "
                            "criteria. Answer ONLY JSON: "
                            '{"complete": bool, "missing": [short strings]}. '
                            "Be strict but only about what the criteria literally require."
                        ),
                    },
                    {
                        "role": "user",
                        "content": json.dumps(
                            {
                                "acceptance_criteria": criteria,
                                "artifacts": listing[:60],
                                "deterministic_missing": det_missing,
                            },
                            ensure_ascii=False,
                        ),
                    },
                ],
            }
        ).encode("utf-8")
        req = urllib.request.Request(
            "https://openrouter.ai/api/v1/chat/completions",
            data=body,
            headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
        )
        try:
            with urllib.request.urlopen(req, timeout=120) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            text = (data.get("choices") or [{}])[0].get("message", {}).get("content", "")
            m = re.search(r"\{.*\}", text, re.S)
            if m:
                verdict = json.loads(m.group(0))
                model_missing = [str(x) for x in verdict.get("missing") or []]
                complete = (
                    bool(verdict.get("complete"))
                    and not det_missing
                    and bool(listing)
                )
                print(json.dumps({
                    "complete": complete,
                    "deterministic_missing": det_missing,
                    "model_missing": model_missing,
                }, ensure_ascii=False))
                return 0 if complete else 10
        except Exception:
            pass  # model judge failed: fall through to deterministic verdict

    complete = bool(det_refs) and not det_missing and bool(listing)
    print(json.dumps({
        "complete": complete,
        "deterministic_missing": det_missing,
        "model_missing": model_missing,
    }, ensure_ascii=False))
    return 0 if complete else 10


if __name__ == "__main__":
    sys.exit(main())
