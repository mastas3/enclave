# Requirements

Enclave is alpha software built for one workflow: an opencode parent delegating
cells to agent children in herdr panes. This page states what is supported so the
rest of the docs do not have to guess.

## Supported platforms

- **Linux**: supported for build and test, and for live runs with herdr plus a
  local agent CLI.
- **macOS**: supported, and the only platform with the optional integrations
  below.
- **Windows**: not supported natively; WSL is untested.

The build and test suite run on Linux and macOS in CI.

## Required everywhere

- **Node.js >= 22** (build, test and the firewall CLI).
- **zsh** (the `bin/` scripts use zsh).
- **python3** (the `bin/*.py` helpers).
- **git**.

macOS additionally provides:

- `sandbox-exec` for the default worker sandbox.
- Keychain access for token extraction.
- `screencapture` for witness runs that need a screen grab.

On Linux those extras are absent; the matching features are skipped or use the
fallbacks documented in `docs/capability.md`.

## Live runs

Live child runs also require:

- **herdr 0.8 or newer**, with its server running, plus the `herdr` CLI.
- An agent CLI that herdr can spawn: **opencode**, **claude**, or **codex**.
- A parent model. A local abliterated model is recommended (the mission stays on
  the machine); a hosted one is faster but sees the mission.
- For `--child claude` or `--child codex`, the CLI's own **subscription login** —
  no per-token API key. `--child opencode` (the default) uses whatever provider
  and key opencode is configured with.
- The child model is only selected for `opencode`; `claude`/`codex` use their
  CLI defaults (or `--child-model`). Model *tiers* in the ladder apply to
  `opencode` children; for subscription children the ladder still raises
  abstraction.

## No-key demo

`bin/demo.sh` and `bin/enclave-run.sh --dry` work with only the required tools:
Node, zsh, python3 and git. They need no herdr, no agent CLI, no model and no API
key. Use them to check an install and to see the ladder and persona output before
connecting a live model. See `docs/demo.md`.
