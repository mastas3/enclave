# easy-enclave — coordinator-free enclave (any model)

Run sanitized micro-tasks through child agents with NO orchestrator model.
One command from brief → artifacts. Works with any OpenRouter model
(default: DeepSeek V4.1 Flash).

## Quick start

```bash
# 1. Write a brief (copy a template from templates/brief-templates.md)
cp $ENCLAVE/templates/brief-templates.md my-task.md
#    edit it: Objective / Acceptance / Files / Facts

# 2. Run
$ENCLAVE/bin/enclave-run.sh my-task.md

# 3. Pick up the artifacts
ls $ENCLAVE/missions/easy-<name>/output/
```

## Options

```bash
enclave-run.sh <brief.md> [options]
  --model openrouter/<id>      child model (default deepseek/deepseek-v4.1-flash;
                               env ENCLAVE_CHILD_MODEL overrides default)
  --name <cell-id>             mission/cell name (default: brief filename + time)
  --level N                    start at abstraction rung N (1-6)
  --tier 0|1|2                 start at model tier (guarded/abliterated/local)
  --network none|restricted|full
  --rephrase-model <id>        model used to re-abstract on retry
                               (env ENCLAVE_REPHRASE_MODEL, default same as child)
  --dry                        print the rung plan, card and spec; write nothing
```

The escalation ladder (`fw/src/policy.ts`) owns abstraction and model tier; each
child ends by writing `output/result.json` and the loop advances only on that verdict.

## How it works

1. **Spec build** — `easy-spec.py` converts your markdown brief into a
   CellSpec JSON (objective, acceptance criteria, allowlisted files, facts).
2. **Sandbox** — `fw.sh materialize` builds an isolated cell in
   `~/.enclave-sandbox/<name>/` (task.md, context/, output/); the cell gets
   its own `opencode.json` (pinned model) + isolated HOME with auth copied in.
3. **Child** — `spawn-child.sh` opens a herdr pane, waits for the child
   model to be ready, prompts "Read task.md and implement it", and waits.
4. **Collect** — artifacts in the cell's `output/` are copied to the mission
   dir. The child is always retired; the cell is kept for audit.
5. **Verdict ladder (no coordinator needed)** — the child writes
   `output/result.json` (`passed|refused|blocked|partial`). Anything but
   `passed` advances the policy rung: a stronger abstraction level, then a
   more liberated model tier, finally the atom is returned to the parent.
   A `passed` verdict is still confirmed by `easy-verify.py`; failure demotes
   it to `partial`.

## Writing good briefs

- **Neutral by default**: write the brief the way you'd describe it to a
  contractor ("extend the ingestion pipeline", "the dataset") — the ladder
  will save you on sensitive topics anyway, but starting neutral saves attempts.
- One task per brief. If you need three things, run three briefs.
- `## Files` = repo-relative paths the child needs (copied into the sandbox).
  Everything else in the cell is neutral.
- Acceptance criteria should be checkable by running tests/commands — the
  child proves its own work.

## Where things live

- Missions: `$ENCLAVE/missions/easy-<name>/`
  (brief.md, spec*.json, output/, pane-tail logs on failure)
- Cells: `~/.enclave-sandbox/<name>/` (audit trail; safe to delete)
- Templates: `templates/brief-templates.md`

## Failure modes

- `model API/connectivity` → auto-retried (same spec)
- `refused` → next attempt with re-abstracted spec
- 3 failures → inspect `missions/easy-<name>/pane-tail-*.log`, abstract the
  brief by hand, rerun.
