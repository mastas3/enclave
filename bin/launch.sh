#!/usr/bin/env zsh
# Launch the orchestrator opencode session. The orchestrator is parent-model
# agnostic; an abliterated parent is optional. Parent model precedence:
#   --model X  >  ENCLAVE_MODEL  >  parentModel in ~/.config/enclave/config.json
#   >  abliterated default (only if its API key exists)  >  opencode's own default.
# A missing abliteration key only means no default is imposed; it never fails.
set -euo pipefail
ENCLAVE_DIR="$(cd "$(dirname "$0")/.." && pwd)"
ABL_KEY_FILE="$HOME/.config/opencode/secrets/abliterationai/api-key"
ABL_MODEL="abliterationai/abliterated-model-large-v2"
CONFIG_FILE="$HOME/.config/enclave/config.json"

MODEL=""
ARGS=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --model) MODEL="$2"; shift 2 ;;
    --model=*) MODEL="${1#--model=}"; shift ;;
    *) ARGS+=("$1"); shift ;;
  esac
done

if [[ -z "$MODEL" && -n "${ENCLAVE_MODEL:-}" ]]; then
  MODEL="$ENCLAVE_MODEL"
fi
if [[ -z "$MODEL" && -f "$CONFIG_FILE" ]]; then
  MODEL="$(python3 - "$CONFIG_FILE" <<'PY'
import json, sys
try:
    print(json.load(open(sys.argv[1])).get("parentModel") or "")
except Exception:
    print("")
PY
)"
fi
if [[ -z "$MODEL" ]]; then
  if [[ -f "$ABL_KEY_FILE" ]]; then
    MODEL="$ABL_MODEL"
  else
    echo "warning: no parent model selected and no abliteration API key - using opencode's default" >&2
  fi
fi

if [[ -f "$ABL_KEY_FILE" ]]; then
  export ABLITERATION_API_KEY="$(cat "$ABL_KEY_FILE")"
elif [[ "$MODEL" == *abliterat* ]]; then
  echo "warning: parent model $MODEL needs an abliteration API key, missing at $ABL_KEY_FILE - continuing" >&2
fi

if [[ -n "$MODEL" ]]; then
  echo "==> parent model: $MODEL"
  ARGS+=(--model "$MODEL")
else
  echo "==> parent model: opencode default"
fi

if ! herdr status 2>/dev/null | grep -q "status: running"; then
  echo "warning: herdr server is not running - children cannot be spawned until it is" >&2
fi
cd "$ENCLAVE_DIR"
exec opencode "${ARGS[@]}"
