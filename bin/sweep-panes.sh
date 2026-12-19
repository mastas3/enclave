#!/usr/bin/env zsh
# sweep-panes.sh — close leaked enclave worker panes.
# A "leaked" pane is any herdr pane whose cwd is inside the enclave sandbox root
# (~/.enclave-sandbox/) — i.e. a child agent left running after its task/mission.
#
# Usage:
#   sweep-panes.sh            # close all leaked panes (prints what it closed)
#   sweep-panes.sh --dry-run  # list only, close nothing
#   sweep-panes.sh --keep <cell-dir>   # keep panes of one active cell
# Run at mission start and mission end.
set -euo pipefail

SANDBOX_ROOT="${ENCLAVE_SANDBOX_ROOT:-$HOME/.enclave-sandbox}"
DRY_RUN=0
KEEP=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY_RUN=1; shift ;;
    --keep)    KEEP="${2:?--keep needs a cell dir}"; shift 2 ;;
    *) echo "usage: sweep-panes.sh [--dry-run] [--keep <cell-dir>]" >&2; exit 2 ;;
  esac
done

[[ -d "$SANDBOX_ROOT" ]] || { echo "no sandbox root at $SANDBOX_ROOT — nothing to sweep"; exit 0; }

# Normalize keep path for prefix comparison
if [[ -n "$KEEP" ]]; then
  KEEP="$(cd "$KEEP" && pwd)"
fi

CLOSED=0
FOUND=0
while IFS=$'\t' read -r pane_id cwd agent; do
  [[ "$cwd" == "$SANDBOX_ROOT"/* ]] || continue
  if [[ -n "$KEEP" && "$cwd" == "$KEEP"* ]]; then
    echo "keep   $pane_id  $cwd"
    continue
  fi
  FOUND=1
  if [[ $DRY_RUN -eq 1 ]]; then
    echo "leaked $pane_id  $cwd  ($agent)"
  else
    if herdr pane close "$pane_id" >/dev/null 2>&1; then
      echo "closed $pane_id  $cwd  ($agent)"
      CLOSED=$((CLOSED + 1))
    else
      echo "FAILED to close $pane_id  $cwd" >&2
    fi
  fi
done < <(herdr pane list 2>/dev/null | python3 -c "
import json, sys
d = json.load(sys.stdin)
panes = d.get('result', {}).get('panes', [])
if isinstance(panes, dict):
    panes = list(panes.values())
for p in panes:
    cwd = p.get('cwd') or ''
    agent = p.get('agent') or 'shell'
    print(f\"{p.get('pane_id','')}\t{cwd}\t{agent}\")
")

if [[ $DRY_RUN -eq 1 ]]; then
  [[ $FOUND -eq 0 ]] && echo "clean — no leaked enclave panes"
else
  echo "swept: $CLOSED pane(s) closed"
fi
