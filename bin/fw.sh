#!/usr/bin/env zsh
# Context firewall CLI wrapper.
# Usage: fw.sh <materialize|validate|inspect|report> [args...]
# Requires fw/dist built (cd fw && npm install && npm run build).
set -euo pipefail
ENCLAVE_DIR="$(cd "$(dirname "$0")/.." && pwd)"
CLI="$ENCLAVE_DIR/fw/dist/cli.js"
if [[ ! -f "$CLI" ]]; then
  echo "error: $CLI not found — run: cd fw && npm install && npm run build" >&2
  exit 1
fi
exec node "$CLI" "$@"
