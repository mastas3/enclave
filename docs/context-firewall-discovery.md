# Context Firewall — Discovery (historical, pre-implementation)

> Superseded by `docs/context-firewall.md`. Kept for the design rationale.

## How Enclave works today

- `bin/launch.sh` starts an opencode orchestrator (Abliteration Model Large V2).
- Orchestrator writes the real mission in `missions/` (private, prompt-only).
- `bin/new-cell.sh` creates `cells/cell-NN/` (with a child-facing `AGENTS.md`),
  orchestrator hand-writes `task.md` + sanitized inputs, `output/` for hand-offs.
- `bin/spawn-child.sh` opens a herdr tab with cwd = the cell and starts
  `claude --dangerously-skip-permissions` or `codex --yolo` in it.
- Orchestrator prompts the child, collects output, `bin/retire-child.sh` closes the pane.
- Integration/verification is done by the orchestrator itself.

## Where context enters a child today

| channel | state |
|---|---|
| task.md + copied input files | manually curated by orchestrator (works, unaudited) |
| cell `AGENTS.md` | neutral, fine |
| parent-dir config (`AGENTS.md`/`CLAUDE.md` walked up from cell cwd) | **leak**: cell lives inside the enclave repo → children can load the *orchestrator's own* `AGENTS.md` (reveals a compartmentalized orchestrator exists) |
| home config (`~/.claude/CLAUDE.md`, `~/.codex/*`, plugins) | **leak**: personal/identity/other-project context loads into every child |
| env vars (incl. `ABLITERATION_API_KEY` exported by launch.sh in the orchestrator's shell; children inherit the pane env) | **potential leak** |
| full filesystem | children run with normal user permissions and *can* read `missions/`, other cells, `~/.config/opencode/secrets/`, git config, ssh config |
| network | unrestricted in child shells |

## What is enforced vs prompt-only today

- ENFORCED: nothing structural. Panes die on retire (session context ends) — that part is real.
- PROMPT_ONLY: "work only inside this directory", "do not read outside", sanitization of
  task.md (human discipline), one-task-per-child.

## Likely leakage paths (ranked)

1. Upward config discovery (parent AGENTS.md/CLAUDE.md from the cell cwd).
2. Home-level agent config (identity, other projects, plugins).
3. Child freely reading `missions/`, secrets dirs, git/ssh config if it disobeys or is curious.
4. Env inheritance from the orchestrator's shell.
5. Orchestrator accidentally pasting mission facts into task.md (no checklist, no audit).
6. Cross-cell: cells sit as siblings; nothing stops child A reading cell B.

## Smallest clean architecture

`fw/` TypeScript lib (Node 22, ESM, vitest) + thin bin/ wiring:

```
mission (orchestrator, private)
  → CellSpec (typed: task + allowlisted context + policy + provenance)
  → Context Compiler (classification, secret strip, identity aliasing; fail-closed)
  → Materializer (build worker dir in a SANDBOX ROOT outside any repo)
  → worker (claude/codex in herdr pane, cwd = materialized cell)
  → manifest + JSONL audit (exposure/redactions) → orchestrator integrates → retire
```

Key decisions:

- Worker cells materialize under a sandbox root (default `~/.enclave-sandbox/`),
  NOT inside the enclave repo — kills leak #1 and most of #3/#6 structurally.
- `cells/` in the repo remains the orchestrator-side audit record (spec, manifest, audit).
- Path safety in materializer: reject absolute paths, `..`, symlink escape; tests.
- Secret detection + identity aliasing with a private reconstruction mapping.
- Every exposure appended to `exposure.jsonl`; every redaction to `redactions.jsonl`.
- Labels everywhere: ENFORCED / BEST_EFFORT / PROMPT_ONLY (see main doc).

Known residual gaps (documented, not solved in V1): home-level agent config and env
inheritance are BEST_EFFORT/PROMPT_ONLY (herdr panes are interactive user shells);
network restriction in child shells is PROMPT_ONLY.
