#!/usr/bin/env zsh
# Install Enclave: build the firewall, install the opencode skill + /enclave command,
# write ~/.config/enclave/config.json, and link the `enclave` launcher into ~/.local/bin.
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
CONFIG_DIR="$HOME/.config/enclave"
CONFIG="$CONFIG_DIR/config.json"
OC_DIR="${OPENCODE_CONFIG_DIR:-$HOME/.config/opencode}"
BIN_DIR="${ENCLAVE_BIN_DIR:-$HOME/.local/bin}"

say() { print -r -- "==> $*" }
warn() { print -r -- "!!  $*" >&2 }

say "enclave repo: $REPO"

# --- prerequisites ---------------------------------------------------------
if ! command -v node >/dev/null 2>&1; then
  warn "node not found (need >= 22): https://nodejs.org"; exit 1
fi
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
(( NODE_MAJOR >= 22 )) || { warn "node >= 22 required (found $(node -v))"; exit 1; }
command -v python3 >/dev/null 2>&1 || { warn "python3 not found"; exit 1; }
command -v git >/dev/null 2>&1 || warn "git not found (optional for running, needed for plan/link)"
command -v zsh >/dev/null 2>&1 || { warn "zsh not found"; exit 1; }
say "node $(node -v), python3 $(python3 -V 2>&1 | awk '{print $2}')"

# --- build fw --------------------------------------------------------------
if [[ ! -d "$REPO/fw/node_modules" ]]; then
  say "installing fw dependencies"
  (cd "$REPO/fw" && npm install)
fi
say "building fw"
(cd "$REPO/fw" && npm run build >/dev/null)
[[ -f "$REPO/fw/dist/cli.js" ]] || { warn "build produced no fw/dist/cli.js"; exit 1; }

# --- config ----------------------------------------------------------------
mkdir -p "$CONFIG_DIR"
python3 - "$CONFIG" "$REPO" <<'PY'
import json, os, sys
path, repo = sys.argv[1], sys.argv[2]
cfg = {}
if os.path.exists(path):
    try: cfg = json.load(open(path))
    except Exception: cfg = {}
cfg["enclaveDir"] = repo
cfg.setdefault("defaultChild", "claude")
cfg.setdefault("sandboxRoot", "~/.enclave-sandbox")
cfg.setdefault("promptTimeoutMs", 3600000)
json.dump(cfg, open(path, "w"), indent=2)
print("==> config: " + path)
PY

# --- opencode skill + command ---------------------------------------------
mkdir -p "$OC_DIR/skills/enclave" "$OC_DIR/command"
cp "$REPO/integrations/opencode/skills/enclave/SKILL.md" "$OC_DIR/skills/enclave/SKILL.md"
cp "$REPO/integrations/opencode/command/enclave.md" "$OC_DIR/command/enclave.md"
say "installed skill:   $OC_DIR/skills/enclave/SKILL.md"
say "installed command: $OC_DIR/command/enclave.md"

# --- launcher --------------------------------------------------------------
mkdir -p "$BIN_DIR"
ln -sf "$REPO/bin/enclave" "$BIN_DIR/enclave"
say "linked launcher:   $BIN_DIR/enclave"
case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *) warn "$BIN_DIR is not on PATH — add it to call \`enclave\` directly" ;;
esac

# --- optional live pieces --------------------------------------------------
command -v herdr >/dev/null 2>&1 && say "herdr: found" || warn "herdr not found — live child runs need it (offline demo still works)"
command -v opencode >/dev/null 2>&1 && say "opencode: found" || warn "opencode not found — the /enclave skill needs it"
for c in claude codex; do
  command -v "$c" >/dev/null 2>&1 && say "$c: found" || true
done

echo
echo "Done. Try:"
echo "  enclave doctor        # check the install"
echo "  enclave demo          # offline tour, no keys"
echo "  enclave run <brief>"
echo "  /enclave <request>    # from inside opencode"
