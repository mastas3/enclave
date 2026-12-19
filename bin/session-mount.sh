#!/usr/bin/env zsh
# session-mount.sh — give one cell narrow, controlled access to the real logged-in
# session (browser cookies, a live Chrome devtools port, named env tokens) WITHOUT
# exposing all of HOME. Everything lands under <cell>/context/session/ as copies;
# the real profile, dotfiles, keys and other projects stay outside the cell.
#
# Usage: session-mount.sh <cellDir> [--cookies FILE] [--cdp PORT]
#                         [--token NAME[=VALUE]] [--out]
#   --cookies FILE       copy a Netscape cookies.txt verbatim into
#                        context/session/cookies.txt (cookies are the point, so
#                        nothing is structurally redacted)
#   --cdp PORT           if a Chrome DevTools endpoint answers on that port, write
#                        context/session/cdp.md; the profile itself is never copied
#   --token NAME[=VALUE] with =VALUE write it to context/session/env.md; without,
#                        read printenv NAME. Secret values never hit stdout.
#   --out                emit session-manifest.json on stdout (summary goes to stderr)
#
# Writes <cell>/session-manifest.json listing what was mounted, from where, when.
# Idempotent: a mount of the same kind/name/target is replaced, earlier mounts kept.
set -euo pipefail
umask 077

err() { echo "session-mount: error: $*" >&2; exit 1; }
usage() {
  echo "usage: session-mount.sh <cellDir> [--cookies FILE] [--cdp PORT] [--token NAME[=VALUE]] [--out]" >&2
  exit 2
}

CELL=""
COOKIES=()
TOKENS=()
CDP=""
OUT=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --cookies) COOKIES+=("${2:?--cookies needs a file}"); shift 2 ;;
    --cdp)     CDP="${2:?--cdp needs a port}"; shift 2 ;;
    --token)   TOKENS+=("${2:?--token needs NAME[=VALUE]}"); shift 2 ;;
    --out)     OUT=1; shift ;;
    --)        shift; break ;;
    -h|--help) usage ;;
    -*)        err "unknown flag: $1" ;;
    *)         [[ -z "$CELL" ]] && CELL="$1" || err "unexpected argument: $1"; shift ;;
  esac
done

[[ -n "$CELL" ]] || usage
[[ -d "$CELL" ]] || err "cell dir not found: $CELL"
[[ -f "$CELL/task.md" ]] || err "$CELL/task.md not found — write the task first"
(( ${#COOKIES[@]} + ${#TOKENS[@]} + ${#CDP} )) || err "nothing to mount (use --cookies, --cdp or --token)"

ABS_CELL="$(cd "$CELL" && pwd)"
SESSION_DIR="$ABS_CELL/context/session"
mkdir -p "$SESSION_DIR"
chmod 700 "$SESSION_DIR"

abspath() {
  local d
  d="$(cd "$(dirname "$1")" && pwd)"
  print -r -- "$d/$(basename "$1")"
}

# New mounts are collected as TSV (kind, name, target, source) and merged into the
# manifest by python so quoting stays correct. Values are never stored, only names.
NEW_TSV="$(mktemp)"
NEW_ENV="$(mktemp)"
OVERRIDE_TSV="$(mktemp)"
trap 'rm -f "$NEW_TSV" "$NEW_ENV" "$OVERRIDE_TSV"' EXIT

# --- cookies -----------------------------------------------------------------
if (( ${#COOKIES[@]} > 1 )); then
  echo "session-mount: warning: ${#COOKIES[@]} --cookies given — only the last one is kept" >&2
fi
for src in "${COOKIES[@]}"; do
  [[ -f "$src" ]] || err "cookies file not found: $src"
  [[ -r "$src" ]] || err "cookies file not readable: $src"
  cp "$src" "$SESSION_DIR/cookies.txt"
  chmod 600 "$SESSION_DIR/cookies.txt"
  print -r -- "cookies"$'\t'"$SESSION_DIR/cookies.txt"$'\t'"$(abspath "$src")" >> "$NEW_TSV"
done

# --- devtools port -----------------------------------------------------------
if [[ -n "$CDP" ]]; then
  [[ "$CDP" =~ '^[0-9]+$' ]] || err "--cdp needs a numeric port, got: $CDP"
  if curl -sf --max-time 2 "http://localhost:$CDP/json/version" >/dev/null 2>&1; then
    cat > "$SESSION_DIR/cdp.md" <<EOF
# Live browser session (CDP)

A Chrome instance is running with DevTools on port $CDP. Attach to the existing
profile instead of copying it:

\`\`\`js
const browser = await chromium.connectOverCDP("http://127.0.0.1:$CDP");
\`\`\`

Do not launch a fresh browser with a copied profile — the live one already holds
the logged-in state.
EOF
    chmod 600 "$SESSION_DIR/cdp.md"
    print -r -- "cdp"$'\t'"$SESSION_DIR/cdp.md"$'\t'"http://127.0.0.1:$CDP" >> "$NEW_TSV"
  else
    echo "session-mount: warning: no DevTools endpoint on port $CDP — skipped --cdp" >&2
  fi
fi

# --- env tokens --------------------------------------------------------------
if (( ${#TOKENS[@]} )); then
  ENV_MD="$SESSION_DIR/env.md"

  for spec in "${TOKENS[@]}"; do
    name="${spec%%=*}"
    [[ "$name" =~ '^[A-Za-z_][A-Za-z0-9_]*$' ]] || err "invalid token name: $name"
    if [[ "$spec" == *=* ]]; then
      value="${spec#*=}"
    else
      printenv "$name" >/dev/null 2>&1 || err "token $name is not set in the environment"
      value="$(printenv "$name")"
    fi
    escaped="${value//\'/\'\\\'\'}"
    print -r -- "export $name='$escaped'" >> "$NEW_ENV"
    print -r -- "$name" >> "$OVERRIDE_TSV"
    print -r -- "token"$'\t'"$ENV_MD"$'\t'"env"$'\t'"$name" >> "$NEW_TSV"
  done

  # Merge with an existing env.md: keep earlier exports, replace same-named ones.
  python3 - "$ENV_MD" "$NEW_ENV" "$OVERRIDE_TSV" <<'PY'
import os, sys

path, new_env, overrides_file = sys.argv[1:4]
overrides = {l.strip() for l in open(overrides_file) if l.strip()}

kept = []
if os.path.exists(path):
    text = open(path).read()
    if "```sh\n" in text and "\n```" in text:
        body = text.split("```sh\n", 1)[1].split("\n```", 1)[0]
        block = []
        for line in body.splitlines():
            if line.startswith("export ") and block:
                kept.append(block)
                block = [line]
            elif line.startswith("export "):
                block = [line]
            else:
                block.append(line)
        if block:
            kept.append(block)

kept = ["\n".join(b) for b in kept
        if b and b[0].split("=", 1)[0].removeprefix("export ") not in overrides]

with open(path, "w") as fh:
    fh.write("# Session environment\n\n")
    fh.write("Export these before running the artifact (values are secret — do not print them).\n\n")
    fh.write("```sh\n")
    for block in kept:
        fh.write(block + "\n")
    fh.write(open(new_env).read())
    fh.write("```\n")
PY
  chmod 600 "$ENV_MD"
fi

# --- manifest ----------------------------------------------------------------
MANIFEST="$ABS_CELL/session-manifest.json"
NOW="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
python3 - "$MANIFEST" "$ABS_CELL" "$NOW" "$NEW_TSV" <<'PY'
import json, os, sys

manifest, cell, now, tsv = sys.argv[1:5]
mounts = []
if os.path.exists(manifest):
    try:
        mounts = json.load(open(manifest)).get("mounts", [])
    except Exception:
        mounts = []

new = []
with open(tsv) as fh:
    for line in fh:
        parts = line.rstrip("\n").split("\t")
        if len(parts) == 3:
            kind, target, source = parts
            entry = {"kind": kind, "target": os.path.relpath(target, cell), "source": source}
        elif len(parts) == 4:
            kind, target, source, name = parts
            entry = {"kind": kind, "name": name, "target": os.path.relpath(target, cell), "source": source}
        else:
            continue
        new.append(entry)

def key(e):
    return (e.get("kind"), e.get("name", ""), e.get("target"))

merged = {key(e): e for e in mounts}
for e in new:
    merged[key(e)] = e

doc = {"cell": cell, "updatedAt": now, "mounts": list(merged.values())}
with open(manifest, "w") as fh:
    json.dump(doc, fh, indent=2)
    fh.write("\n")
PY
chmod 600 "$MANIFEST"

# --- summary (names only, never values) --------------------------------------
if [[ $OUT -eq 1 ]]; then S=2; else S=1; fi
print -u$S "session-mount: cell $ABS_CELL"
if [[ -s "$NEW_TSV" ]]; then
  for line in "${(@f)$(cat "$NEW_TSV")}"; do
    kind="${line%%$'\t'*}"; rest="${line#*$'\t'}"
    rel="${rest%%$'\t'*}"
    print -u$S "session-mount: mounted $kind -> ${rel#$ABS_CELL/}"
  done
fi
print -u$S "session-mount: manifest ${MANIFEST#$ABS_CELL/}"

if [[ $OUT -eq 1 ]]; then
  cat "$MANIFEST"
fi
