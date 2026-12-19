# Context Firewall

Enclave's Context Firewall gives every child agent **exactly enough context to do its
job, and nothing more** — and makes every exposure auditable.

```
mission (orchestrator, private)
  → CellSpec (typed: task + allowlisted context + policy + provenance)
  → sanitization (secret strip, identity aliasing — fail-closed)
  → materializer (builds the cell dir in a sandbox OUTSIDE any repo)
  → worker (claude/codex in a herdr pane, cwd = materialized cell)
  → manifest + JSONL audit → orchestrator integrates → retire
```

## Architecture

- `fw/` — TypeScript library + CLI (`enclave-fw`), Node 22 ESM, no runtime deps.
  - `src/types.ts` — `CellSpec`, `Classification`, `Clearance`, `ContextItem`
  - `src/secrets.ts` — `detectSecrets` / `containsSecrets` (AWS keys, `sk-…`, JWTs, PEM, env assignments, opaque strings)
  - `src/classify.ts` — heuristic classification, **fail-closed** (uncertain prose → `BUSINESS_SENSITIVE`, never below)
  - `src/alias.ts` — deterministic identity aliasing (`user_a`, `org_a`); the reconstruction mapping stays orchestrator-side
  - `src/manifest.ts` — exposure manifest (counts only, never blocked values)
  - `src/audit.ts` — append-only `exposure.jsonl` / `redactions.jsonl`
  - `src/safety.ts` + `src/materialize.ts` — path validation (`../`, absolute, symlink escape) and cell construction
  - `src/validate.ts` — post-build verification (no symlinks, no `.env`/pem/key files, size cap)
  - `src/cli.ts` — `materialize | validate | inspect | report`
- `bin/fw.sh` — CLI wrapper.
- Materialized worker cells default to `~/.enclave-sandbox/<cellId>/` — **outside the
  enclave repo**, so parent-directory config walking cannot reach `missions/` or the
  orchestrator's own `AGENTS.md`.

## Threat model

Primary goal: **minimize unnecessary disclosure to otherwise trusted workers** — not
stop a malicious agent. Threats: accidental context exposure, excessive repo access,
identity/business leakage, cross-task correlation, accidental secret inclusion.

## What is genuinely enforced vs not

| protection | status |
|---|---|
| Cell contains only allowlisted files (no `../`, absolute paths, symlink escape) | **ENFORCED** (materializer + tests) |
| Worker cell outside the repo → no parent AGENTS.md/CLAUDE.md/git walking | **ENFORCED** (sandbox root) |
| Post-build validation (no symlink/.env/pem/keys inside cell) | **ENFORCED** (`validate`) |
| Secret detection + identity aliasing before dispatch | **ENFORCED** if the orchestrator uses them (library + tests); the discipline of *applying* them per task is orchestrator procedure |
| One task, one session (pane destroyed on retire) | **ENFORCED** (herdr pane close) |
| Exposure/redaction audit trail | **ENFORCED** (JSONL append) |
| Env allowlist (children get only PATH/TERM/LANG/TZ/SHELL/USER/LOGNAME/HOME/TMPDIR + narrowly injected agent credentials) | **ENFORCED** (`bin/worker-env.sh`, `env -i`) |
| Isolated per-cell HOME (`<cell>/.home`) — no host `~/.claude`, `~/.codex`, `~/.ssh` | **ENFORCED** (`bin/worker-env.sh`) |
| network: "none" (no network at all) | **ENFORCED** on macOS (`sandbox-exec` deny network — verified: DNS + HTTP fail). Only viable for local-model workers or non-agent processes; cloud agents (claude/codex/opencode) need their model API |
| network: "restricted" (DNS+443 only) | **NOT VIABLE** on this host — SBPL ip-filter allow rules do not restore DNS under `deny network*` (Tailscale MagicDNS); degrades to full with a warning |
| Home-level agent config (`~/.claude/CLAUDE.md` plugins, SuperClaude) | **BEST_EFFORT** — isolated HOME prevents config-file loading; keychain-based auth is unaffected. Claude first-run dialogs (trust) may appear and are answered in-pane |
| Worker's own shell network when policy is full | PROMPT_ONLY |
| "Work only in this cell" instruction | PROMPT_ONLY (but now backed by the files simply not being present) |

### Agent credential injection (narrow, per kind)

- **claude**: OAuth token extracted from the macOS keychain at spawn and passed as
  `CLAUDE_CODE_OAUTH_TOKEN` (keychain lookup is HOME-path sensitive; the token never
  touches the cell filesystem).
- **codex**: `~/.codex/auth.json` copied into the isolated HOME only when the command
  is `codex`.
- **opencode**: relies on its own global auth (untested under scrubbed env — verify
  before relying on it for API-key auth).

## CellSpec lifecycle

```
missions/<id>.md (private)
  ↓ orchestrator decomposes + abstracts
spec.json  (CellSpec: objective, acceptance criteria, files[], facts[], interfaces[], policy)
  ↓ bin/fw.sh materialize spec.json [--root DIR]
~/.enclave-sandbox/<cellId>/{task.md,WORKER.md,context/,output/}   ← the worker sees ONLY this
  ↓ bin/spawn-child.sh <kind> <sandboxCellDir>
worker runs → output/ collected → retire-child.sh
  ↓ orchestrator-side record: spec.json + manifest.json (+ exposure.jsonl, redactions.jsonl)
inspection: bin/fw.sh inspect <recordDir> | report <firewallDir>
```

## Classifications

`PUBLIC, TECHNICAL, PROJECT_INTERNAL, BUSINESS_SENSITIVE, IDENTITY, PERSONAL_DATA,
SECRET, CREDENTIAL, MISSION_SECRET` — explicit label wins; heuristics next; **fail
closed** when uncertain.

## Clearances

`LEVEL_0` … `LEVEL_5` exist in the type system; children should normally get LEVEL_0–2,
only the orchestrator holds LEVEL_5. V1 records clearance on the spec/manifest; the
policy engine that gates exposure by clearance is roadmap (NEXT).

## Context requests

If a child reports missing info, the orchestrator answers with a *minimally expanded*
spec (add the fact/file, re-materialize a fresh cell) — never by pasting mission
context into the child's pane. Log every expansion in `redactions.jsonl`-style audit.

## Contract cells

A cell does not need a prose objective. `CellTask` accepts a `unit` plus a
`promptTemplate`, and `materialize` renders `task.md` from the template instead
of pasting an objective:

- `{ kind: "test", file, target?, types? }` + `"pass-tests"` - implement until the
  tests pass.
- `{ kind: "pairs", dir }` + `"match-pairs"` - reproduce the pair examples.

The rendered task contains only a path and a fixed instruction. Nothing from the
mission, no nouns from the product. Keep the objective optional and use it only
for `inspect`.

Design rule: a cell may know at most one of *what*, *who*, *why*. If it knows two,
the mission is reconstructable.

### Planning contract cells

```
bin/fw.sh plan <repo> --tests test/a.test.ts,test/b.test.ts --id M --out missions/M/cells
```

One cell per test file, sliced to that test and its transitive imports, plus one
wiring cell when there is more than one. The task is rendered from the template,
never authored. `--notes FILE` flags capitalized terms from the private note that
survive into `task.md`; `--strict` exits 2 when any do. Caps a cell at 25 files
and refuses rather than guessing.

`plan` writes only `spec.json`. `materialize` still builds the sandbox.

### Leak lint

```
bin/fw.sh lint <cellsDir> [--notes FILE] [--banned a,b] [--allow N] [--guess-cmd "cmd"]
```

Renders every planned `task.md` and checks it against the private notes: banned and
capitalized terms, note-word overlap, and an optional external guess command that
returns `{"confidence": number}`. Exit 2 when a cell leaks, 1 on bad invocation.
Run it before `materialize`; after 3 failed rewrites, stop and ask the user.

`--guess-cmd "$ENCLAVE/bin/guess.sh"` adds a model guess test: the runner reads the
cell and returns `{"mission","domain","confidence"}`, and an alias hit above `--guess-max`
fails the cell. `bin/guess.sh` resolves an HTTP provider from the opencode config,
falls back to ollama, then `opencode run`; `ENCLAVE_GUESS_MODEL` and `guessModel`
override the model. Calibrate it with `fw.sh bench` (see `bench/README.md`).

### Ladder and correlation

```
bin/fw.sh escalate <cellsDir> --level N [--out DIR] [--notes FILE] [--banned a,b]
bin/fw.sh correlate <cellsDir> --cmd "$ENCLAVE/bin/guess.sh" [--threshold 0.5]
```

`escalate` rewrites cells deterministically along the ladder: 1 literal, 2 neutralized,
3 generic, 4 contract-only, 5 machine (criteria moved to `context/interfaces/contract.json`).
Use it after a refusal; each level is a new cell and a new child.

`correlate` asks a model whether any two cells belong to the same mission. Exit 2 means
they are correlated - the aggregation leak that per-cell lint cannot see. Requires at
least two cells; caps at eight.

Wiring cells are opt-in (`plan --wiring`); they attach every file and are the broadest
cell in a plan, so leave them out unless cells share modules.

### Linking outputs

```
bin/fw.sh link <outputsDir> <repo> [--test-cmd "npm test"] [--force] [--dry-run]
```

Copies `<outputsDir>/<cell>/output/**` into the repo, applying `cell-wiring` last,
then runs the test command and exits 2 if it fails. Regular files only, unsafe paths
and symlinks skipped, no overwrite without `--force`. `--dry-run` reports the copies
without touching the repo.

## Known limitations

- Home-level agent config + env inheritance leak into children (BEST_EFFORT above).
- Secret detection is regex-heuristic; determined or novel formats can pass.
- Semantic generalization of objectives is manual (orchestrator discipline) in V1.
- Outbound (child → orchestrator) filtering is not yet automated.
