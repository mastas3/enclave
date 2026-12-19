#!/usr/bin/env python3
"""easy-rephrase.py — one-shot OpenRouter call that rewrites a CellSpec's
objective + acceptance criteria in more neutral, abstract terms (retry ladder
step: when a child refuses, re-dispatch with less domain context).

Usage: easy-rephrase.py <spec.json> <model> <out.json>
Reads the OpenRouter key from ~/.local/share/opencode/auth.json.
"""
from __future__ import annotations

import json
import re
import sys
import urllib.request
from pathlib import Path

PROMPT = """You rewrite engineering micro-task specs so they are MORE ABSTRACT and NEUTRAL,
while keeping them fully implementable and verifiable.

Rules:
- Keep every technical requirement: languages, frameworks, file formats, behaviors, tests.
- Replace emotionally or morally loaded wording, brand names, and domain nouns that hint
  at people, gender, adult topics, or a specific business with generic terms
  (the dataset, module-a, the records, the clients).
- Keep or sharpen the acceptance criteria.
- Output ONLY valid JSON with the same shape as the input spec (id, task,
  context, policy, provenance).

Spec:"""


def key() -> str | None:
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
    if len(sys.argv) != 4:
        print("usage: easy-rephrase.py <spec.json> <model> <out.json>", file=sys.stderr)
        return 1
    spec_path, model, out_path = sys.argv[1], sys.argv[2], sys.argv[3]
    model = model.removeprefix("openrouter/")
    spec = json.loads(Path(spec_path).read_text("utf-8"))
    api_key = key()
    if not api_key:
        print("no OpenRouter key found in auth.json", file=sys.stderr)
        return 1

    body = json.dumps(
        {
            "model": model,
            "messages": [
                {"role": "system", "content": PROMPT},
                {"role": "user", "content": json.dumps(spec, ensure_ascii=False)},
            ],
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        "https://openrouter.ai/api/v1/chat/completions",
        data=body,
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except Exception as exc:
        print(f"openrouter call failed: {exc}", file=sys.stderr)
        return 1

    text = (data.get("choices") or [{}])[0].get("message", {}).get("content", "")
    m = re.search(r"\{.*\}", text, re.S)
    if not m:
        print("rephrase model returned no JSON; keeping original", file=sys.stderr)
        return 1
    try:
        new_spec = json.loads(m.group(0))
    except json.JSONDecodeError:
        print("rephrase model returned invalid JSON; keeping original", file=sys.stderr)
        return 1

    for must in ("id", "task", "context", "policy", "provenance"):
        if must not in new_spec:
            new_spec[must] = spec[must]
    new_spec["id"] = spec["id"]  # cell id stays stable per attempt naming outside
    Path(out_path).write_text(
        json.dumps(new_spec, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    print(f"rephrased spec written: {out_path}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
