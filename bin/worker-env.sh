#!/usr/bin/env zsh
# worker-env.sh — scrubs environment and isolates HOME before exec-ing the real worker command.
# Usage: worker-env.sh <cellDir> <networkMode> -- <command...>
#
# Portability: requires zsh and python3. sandbox-exec network isolation is macOS-only;
# on other platforms "none" degrades to an unsandboxed exec.
set -euo pipefail

CELL="$1"
NET="$2"
shift 2
[[ "$1" == "--" ]] || { echo "worker-env: error: expected -- before command" >&2; exit 1; }
shift

ISOLATED_HOME="$CELL/.home"
TMPDIR_PATH="$ISOLATED_HOME/tmp"
mkdir -p "$ISOLATED_HOME" "$TMPDIR_PATH"

CMD_BASENAME="$(basename "$1")"

if [[ "$CMD_BASENAME" == "codex" && -f "$ISOLATED_HOME/.codex/auth.json" ]]; then
  : # already present in isolated home — skip copy
elif [[ "$CMD_BASENAME" == "codex" && -f ~/.codex/auth.json ]]; then
  mkdir -p "$ISOLATED_HOME/.codex"
  cp ~/.codex/auth.json "$ISOLATED_HOME/.codex/auth.json"
fi

if [[ "$CMD_BASENAME" == "claude" && ! -f "$ISOLATED_HOME/.claude.json" ]]; then
  # Fresh isolated HOME triggers claude's first-run onboarding (theme picker +
  # login chooser) even when CLAUDE_CODE_OAUTH_TOKEN is set. Seed the minimal
  # config marking onboarding complete so the child lands straight at the prompt.
  printf '{"hasCompletedOnboarding": true, "theme": "dark"}\n' > "$ISOLATED_HOME/.claude.json"
fi

CLAUDE_TOKEN=""
if [[ "$CMD_BASENAME" == "claude" ]]; then
  # Narrow credential injection: claude's oauth token lives in the macOS keychain.
  # Multiple items share the service "Claude Code-credentials" — since 2026-09 a
  # fresh account-less item holds only mcpOAuth, while the real claudeAiOauth
  # (accessToken/refreshToken) sits under the account named after the local user.
  # Try the account-scoped item first, then the account-less one, and keep
  # whichever actually contains claudeAiOauth. Keychain lookup is HOME-path
  # sensitive, so extract the token here (real HOME) and pass it explicitly.
  CLAUDE_TOKEN="$(python3 - "$USER" <<'PYEOF' 2>/dev/null || true
import json, subprocess, sys

def read(account=None):
    cmd = ["security", "find-generic-password", "-s", "Claude Code-credentials"]
    if account:
        cmd += ["-a", account]
    cmd += ["-w"]
    out = subprocess.run(cmd, capture_output=True, text=True)
    if out.returncode != 0:
        return {}
    try:
        return json.loads(out.stdout.strip())
    except Exception:
        return {}

for candidate in (read(sys.argv[1]), read()):
    token = candidate.get("claudeAiOauth", {}).get("accessToken", "")
    if token:
        print(token)
        break
PYEOF
)"
  if [[ -n "$CLAUDE_TOKEN" ]]; then
    echo "worker-env: injected claude oauth token (keychain)" >&2
  else
    echo "worker-env: warning: no claude token found in keychain — child may not authenticate" >&2
  fi
fi

echo "worker-env: home=$ISOLATED_HOME network=$NET exec=$1" >&2

WHOAMI="$(whoami)"
# Build allowlist environment as array to handle values with spaces
ENV_ARGS=(-i)
add_env() { ENV_ARGS+=("$1=$2"); }
add_env PATH        "$PATH"
add_env TERM        "${TERM:-}"
add_env LANG        "${LANG:-}"
add_env TZ          "${TZ:-}"
add_env SHELL       "$(command -v zsh || echo /bin/sh)"
add_env USER        "${USER:-$WHOAMI}"
add_env LOGNAME     "${LOGNAME:-$WHOAMI}"
add_env HOME        "$ISOLATED_HOME"
add_env TMPDIR      "$TMPDIR_PATH"

if [[ -n "$CLAUDE_TOKEN" ]]; then
  add_env CLAUDE_CODE_OAUTH_TOKEN "$CLAUDE_TOKEN"
fi

SBX_NET_DENY='(version 1)(allow default)(deny network*)'

if [[ "$NET" == "none" && -x /usr/bin/sandbox-exec ]]; then
  if /usr/bin/sandbox-exec -p "$SBX_NET_DENY" -- /bin/echo ok >/dev/null 2>&1; then
    exec /usr/bin/env "${ENV_ARGS[@]}" /usr/bin/sandbox-exec -p "$SBX_NET_DENY" -- "$@"
  else
    echo "worker-env: warning: sandbox-exec failed, falling back to plain exec" >&2
    exec /usr/bin/env "${ENV_ARGS[@]}" "$@"
  fi
else
  # NOTE: "restricted" (DNS+443-only via SBPL ip filters) was attempted but is NOT
  # viable on hosts where DNS resolution breaks under `deny network*` (e.g. Tailscale
  # MagicDNS) — ip-filtered allow rules do not restore resolution. "restricted" and
  # "full" therefore run unsandboxed here; only "none" is ENFORCED (see
  # docs/context-firewall.md — labeled BEST_EFFORT).
  if [[ "$NET" == "restricted" ]]; then
    echo "worker-env: note: network=restricted degrades to full (ip-filter sandbox not viable on this host)" >&2
  fi
  exec /usr/bin/env "${ENV_ARGS[@]}" "$@"
fi