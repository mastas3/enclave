#!/usr/bin/env zsh
# Retire a child agent: close its pane so its session context ends here.
# Usage: retire-child.sh <pane-id>
set -euo pipefail
PANE_ID="${1:?usage: retire-child.sh <pane-id>}"
herdr pane close "$PANE_ID"
