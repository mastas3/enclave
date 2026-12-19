#!/usr/bin/env python3
"""easy-secrets.py — fail-closed secret gate for enclave cells (Python port of
fw/src/secrets.ts detectSecrets). Scans spec text + cell files for live
credentials before the child is spawned. Exit 0 = clean, 1 = secrets found
(or scan error), 2 = warnings only (still exits 0 to the caller? No: report
to stderr, exit 0 unless --strict).

Usage: easy-secrets.py <spec.json> <cellDir> [--strict]
Fatal kinds: private-key, bearer, aws, openai, jwt, assignment
Warning kinds: opaque (long opaque blobs — often legit hashes)
"""
from __future__ import annotations
import json, re, sys
from pathlib import Path

FATAL = [
    (re.compile(r"-----BEGIN ((?:[A-Z0-9]+ )*PRIVATE KEY)-----[\s\S]*?-----END \1-----"), "private-key"),
    (re.compile(r"\bBearer[ \t]+[A-Za-z0-9._~+/-]{8,}={0,2}", re.I), "bearer"),
    (re.compile(r"AKIA[0-9A-Z]{16}"), "aws"),
    (re.compile(r"sk-[A-Za-z0-9_-]{20,}"), "openai"),
    (re.compile(r"(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?![A-Za-z0-9_.-])"), "jwt"),
]
OPAQUE = re.compile(r"(?<![A-Za-z0-9+/_=-])(?:[A-Fa-f0-9]{32,}|[A-Za-z0-9+/_-]{40,}={0,2})(?![A-Za-z0-9+/_=-])")

PLACEHOLDER = re.compile(
    r"^(?:x+|\*+|\.+|changeme|change[_-]?me|replace[_-]?me|redacted|placeholder|"
    r"(?:your|example|dummy|sample|test)[_-](?:api[_-]?)?(?:key|token|secret|password|passphrase|private[_-]?key)(?:[_-]here)?)$", re.I)

ASSIGN = re.compile(
    r"(?:^|[ \t;,])(?:export[ \t]+)?(?:[A-Z][A-Z0-9]*_)*(?:API_KEY|TOKEN|SECRET|PASSWORD|PASSPHRASE|PRIVATE_KEY)"
    r"[ \t]*[=:][ \t]*([^\r\n]*)", re.I | re.M)

def _value(raw: str) -> str:
    t = raw.strip()
    if not t or t[0] in "#;": return ""
    if t[0] in "\"'":
        end = t.find(t[0], 1)
        return t[1:end] if end > 0 else t[1:]
    return re.sub(r"[ \t]+[#;].*$", "", t).strip()

def scan(text: str):
    hits = []
    for rx, kind in FATAL:
        for m in rx.finditer(text):
            hits.append((kind, True, m.group(0)[:24] + ("..." if len(m.group(0)) > 24 else "")))
    for m in ASSIGN.finditer(text):
        v = _value(m.group(1))
        if len(v) >= 8 and not PLACEHOLDER.match(v):
            hits.append(("assignment", True, v[:24] + "..."))
    for m in OPAQUE.finditer(text):
        if not PLACEHOLDER.match(m.group(0)):
            hits.append(("opaque", False, m.group(0)[:24] + "..."))
    return hits

def main() -> int:
    args = [a for a in sys.argv[1:] if a != "--strict"]
    strict = "--strict" in sys.argv
    if len(args) != 2:
        print("usage: easy-secrets.py <spec.json> <cellDir> [--strict]", file=sys.stderr)
        return 1
    spec_path, cell = args
    fatal, warn, skipped = [], [], []
    try:
        spec_text = Path(spec_path).read_text("utf-8")
        for kind, is_fatal, sample in scan(spec_text):
            (fatal if is_fatal else warn).append(f"spec.json: {kind} {sample}")
        for f in sorted(Path(cell).rglob("*")):
            if not f.is_file() or f.name in ("spec.json",) or ".verdict" in f.name: continue
            rel = f.relative_to(cell)
            if rel.parts[:2] == ("context", "session"):
                skipped.append(str(rel))              # mounted session capability — infrastructure
                continue
            if ".home" in rel.parts: continue          # provisioned child HOME (auth) — infrastructure
            if rel.name == "opencode.json" and len(rel.parts) == 1: continue  # cell config we install
            try: text = f.read_text("utf-8")
            except Exception: continue
            for kind, is_fatal, sample in scan(text):
                entry = f"{f.relative_to(cell)}: {kind} {sample}"
                if is_fatal or strict: fatal.append(entry)
                else: warn.append(entry)
    except Exception as e:
        print(f"!! secret scan error (fail-closed): {e}", file=sys.stderr)
        return 1
    for w in warn: print(f"warning: {w}", file=sys.stderr)
    if skipped:
        print(f"note: skipped mounted session infrastructure ({len(skipped)}): "
              + ", ".join(skipped), file=sys.stderr)
    if fatal:
        print(f"!! SECRETS FOUND ({len(fatal)}) — cell not shipped:", file=sys.stderr)
        for f in fatal: print(f"   {f}", file=sys.stderr)
        return 1
    print(f"secret gate: clean ({len(warn)} warnings)", file=sys.stderr)
    return 0

if __name__ == "__main__":
    sys.exit(main())
