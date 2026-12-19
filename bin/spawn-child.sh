#!/usr/bin/env zsh
# Spawn a compartmentalized child agent through worker-env.sh wrapper.
# Usage: spawn-child.sh <kind> <cell-dir> [child-name] [--allow-unspec]
#   kind: claude | codex | opencode
#
# Portability: requires zsh and python3. sandbox-exec network isolation is macOS-only.
set -euo pipefail

ALLOW_UNSPEC=0
ARGS=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --allow-unspec) ALLOW_UNSPEC=1; shift ;;
    --model) CHILD_MODEL="${2:?--model needs a value}"; shift 2 ;;
    *) ARGS+=("$1"); shift ;;
  esac
done
set -- "${ARGS[@]}"

KIND="${1:?usage: spawn-child.sh <claude|codex|opencode> <cell-dir> [child-name] [--allow-unspec]}"
CELL="${2:?usage: spawn-child.sh <claude|codex|opencode> <cell-dir> [child-name] [--allow-unspec]}"
NAME="${3:-$(basename "$CELL")}"

[[ -d "$CELL" ]] || { echo "error: cell dir not found: $CELL" >&2; exit 1; }
[[ -f "$CELL/task.md" ]] || { echo "error: $CELL/task.md not found — write the abstracted task first" >&2; exit 1; }

# Firewall gate: a cell must carry a CellSpec (materialized via bin/fw.sh) so that
# allowlisting/sanitization/audit actually happened. Escape hatch for quick manual
# runs: --allow-unspec (recorded in the pane label is NOT enough — use sparingly).
if [[ $ALLOW_UNSPEC -eq 0 && ! -f "$CELL/spec.json" && ! -f "$CELL/../spec.json" ]]; then
  echo "error: no spec.json in $CELL — materialize the cell first:" >&2
  echo "  bin/fw.sh materialize <spec.json>   # builds ~/.enclave-sandbox/<cell-id>/" >&2
  echo "  (or pass --allow-unspec for an unsanitized manual cell)" >&2
  exit 1
fi

# Determine network mode from cell spec. Cloud-backed agents (claude/codex/opencode)
# need network for their model API, so the no-spec default is "full"; a spec that
# declares network "none" is honored (true sandbox — only viable for local-model workers
# or non-agent processes).
NET="full"
if [[ -f "$CELL/spec.json" ]]; then
  NET="$(python3 -c "
import json,sys
try:
    spec=json.load(open('$CELL/spec.json'))
    print(spec.get('policy',{}).get('network','full'))
except Exception:
    print('full')
")"
elif [[ -f "$CELL/../spec.json" ]]; then
  NET="$(python3 -c "
import json,sys
try:
    spec=json.load(open('$CELL/../spec.json'))
    print(spec.get('policy',{}).get('network','full'))
except Exception:
    print('full')
")"
fi

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
WRAPPER="$SCRIPT_DIR/worker-env.sh"

# Neutral tab label: only the cell name, nothing about the mission.
CREATE_JSON="$(herdr tab create --label "$NAME" --no-focus --cwd "$CELL")"
PANE_ID="$(printf '%s' "$CREATE_JSON" | python3 -c 'import json,sys; print(json.load(sys.stdin)["result"]["root_pane"]["pane_id"])')"
if [[ -z "$PANE_ID" ]]; then
  echo "error: could not determine new pane id" >&2
  exit 1
fi

sleep 1  # let the new pane reach its interactive shell prompt

# herdr >= 0.8 `agent start` prepends the kind's canonical executable to AGENT_ARGS,
# so the worker-env wrapper can no longer be passed through it. Run the wrapper
# directly in the pane instead; herdr auto-detects the agent for `agent prompt`
# (target the pane id). Env scrubbing + isolated HOME therefore still hold.

# answer_dialog PANE TEXT — if TEXT appears within TIMEOUT ms, press Enter
# (first-run dialogs always preselect the safe default: trust=yes / dark theme).
answer_dialog() {
  local pane="$1" text="$2" timeout="${3:-60000}"
  if herdr pane wait-output --match "$text" --timeout "$timeout" "$pane" >/dev/null 2>&1; then
    herdr pane send-keys "$pane" Enter >/dev/null 2>&1 || true
    sleep 2
    return 0
  fi
  return 1
}

case "$KIND" in
  claude)
    if [[ -n "$CHILD_MODEL" ]]; then
      herdr pane run "$PANE_ID" "$WRAPPER" "$CELL" "$NET" -- claude --dangerously-skip-permissions --model "$CHILD_MODEL" >/dev/null
    else
      herdr pane run "$PANE_ID" "$WRAPPER" "$CELL" "$NET" -- claude --dangerously-skip-permissions >/dev/null
    fi
    answer_dialog "$PANE_ID" "Choose the text style" 30000       # theme picker -> Dark mode
    answer_dialog "$PANE_ID" "Select login method" 30000        # should not appear when token injected
    answer_dialog "$PANE_ID" "Do you trust the files in this folder" 60000  # trust -> Yes, proceed
    ;;
  codex)
    if [[ -n "$CHILD_MODEL" ]]; then
      herdr pane run "$PANE_ID" "$WRAPPER" "$CELL" "$NET" -- codex --dangerously-bypass-approvals-and-sandbox -m "$CHILD_MODEL" >/dev/null
    else
      herdr pane run "$PANE_ID" "$WRAPPER" "$CELL" "$NET" -- codex --dangerously-bypass-approvals-and-sandbox >/dev/null
    fi
    answer_dialog "$PANE_ID" "Do you trust the contents of this directory" 60000
    ;;
  opencode)
    herdr pane run "$PANE_ID" "$WRAPPER" "$CELL" "$NET" -- opencode >/dev/null
    ;;
  *)
    echo "error: kind must be claude, codex, or opencode" >&2
    herdr pane close "$PANE_ID" >/dev/null 2>&1 || true
    exit 1
    ;;
esac

echo "$NAME $PANE_ID"