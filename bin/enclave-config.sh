#!/usr/bin/env zsh
# Enclave configs TUI — interactive editor for ~/.config/enclave/config.json
# Usage: bin/enclave-config.sh   (requires fzf)
set -euo pipefail

CONFIG_DIR="$HOME/.config/enclave"
CONFIG="$CONFIG_DIR/config.json"
DEFAULTS='{
  "enclaveDir": "~/enclave",
  "parentModel": "abliterationai/abliterated-model-large-v2",
  "defaultChild": "codex",
  "sandboxRoot": "~/.enclave-sandbox",
  "promptTimeoutMs": 3600000,
  "defaultPolicy": {
    "clearance": "LEVEL_1",
    "network": "none",
    "shell": "restricted",
    "git": "none",
    "filesystem": "cell-only"
  }
}'

mkdir -p "$CONFIG_DIR"
[[ -f "$CONFIG" ]] || printf '%s' "$DEFAULTS" > "$CONFIG"

get() { python3 -c "
import json
cfg = json.load(open('$CONFIG'))
for k in '$1'.split('.'):
    cfg = cfg.get(k) if isinstance(cfg, dict) and cfg.get(k) is not None else {}
print(cfg if isinstance(cfg, str) else '')" 2>/dev/null; }

setv() {  # setv <dotted.key> <json-or-string>
  python3 - "$CONFIG" "$1" "$2" <<'EOF'
import json, sys
cfg_path, dotted, raw = sys.argv[1], sys.argv[2], sys.argv[3]
cfg = json.load(open(cfg_path))
try: val = json.loads(raw)
except (ValueError,): val = raw
node = cfg
keys = dotted.split(".")
for k in keys[:-1]: node = node.setdefault(k, {})
node[keys[-1]] = val
json.dump(cfg, open(cfg_path, "w"), indent=2)
print(f"  ✓ {dotted} = {val}")
EOF
}

pick() { printf '%s\n' "$@" | fzf --prompt "$1 ❯ " --height=20% --reverse --no-info || true; }

while true; do
  ACTION=$(printf "parent model    →  %s\ndefault child   →  %s\nsandbox root    →  %s\nprompt timeout  →  %s ms\nclearance       →  %s\nnetwork         →  %s\ngit             →  %s\nshell           →  %s\n---\nreset to defaults\nview raw JSON\nquit" \
    "$(get parentModel)" "$(get defaultChild)" "$(get sandboxRoot)" "$(get promptTimeoutMs)" \
    "$(get defaultPolicy.clearance)" "$(get defaultPolicy.network)" "$(get defaultPolicy.git)" "$(get defaultPolicy.shell)" \
    | fzf --prompt="enclave config ❯ " --height=50% --reverse --border --no-info) || break

  case "$ACTION" in
    "parent model"*)   read "?parent model (provider/model): "; setv parentModel "$REPLY" ;;
    "default child"*)   C=$(pick codex claude); [[ -n "$C" ]] && setv defaultChild "$C" ;;
    "sandbox root"*)    read "?sandbox root path: "; setv sandboxRoot "$REPLY" ;;
    "prompt timeout"*)  read "?timeout in ms: "; setv promptTimeoutMs "$REPLY" ;;
    "clearance"*)        C=$(pick LEVEL_0 LEVEL_1 LEVEL_2 LEVEL_3 LEVEL_4 LEVEL_5); [[ -n "$C" ]] && setv defaultPolicy.clearance "$C" ;;
    "network"*)         C=$(pick none restricted full); [[ -n "$C" ]] && setv defaultPolicy.network "$C" ;;
    "git"*)             C=$(pick none read full); [[ -n "$C" ]] && setv defaultPolicy.git "$C" ;;
    "shell"*)           C=$(pick none restricted full); [[ -n "$C" ]] && setv defaultPolicy.shell "$C" ;;
    "reset"*)           printf '%s' "$DEFAULTS" > "$CONFIG"; echo "  ✓ reset to defaults" ;;
    "view raw JSON"*)   cat "$CONFIG" | less ;;
    *) break ;;
  esac
done
