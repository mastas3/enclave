#!/usr/bin/env zsh
# Enclave one-line installer.
#   curl -fsSL https://raw.githubusercontent.com/mastas3/enclave/main/install.sh | zsh
# Clones the repo (default ~/enclave) and runs bin/install.sh.
# Env overrides: ENCLAVE_HOME, ENCLAVE_REPO_URL.
set -euo pipefail

REPO_URL="${ENCLAVE_REPO_URL:-https://github.com/mastas3/enclave.git}"
DEST="${ENCLAVE_HOME:-$HOME/enclave}"

# Already inside a checkout? run its installer directly.
if [[ -f "${0:A:h}/fw/package.json" && -f "${0:A:h}/bin/install.sh" ]]; then
  exec "${0:A:h}/bin/install.sh" "$@"
fi

if [[ -d "$DEST/.git" ]]; then
  print -r -- "==> updating $DEST"
  git -C "$DEST" pull --ff-only >/dev/null 2>&1 || true
else
  print -r -- "==> cloning enclave into $DEST"
  mkdir -p "$(dirname "$DEST")"
  git clone --depth 1 "$REPO_URL" "$DEST"
fi

exec "$DEST/bin/install.sh" "$@"
