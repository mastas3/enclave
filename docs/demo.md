# Offline demo

`bin/demo.sh` is a self-contained smoke test of the context firewall. It needs a
built firewall and nothing else: no model, no herdr, no network.

Run it from the repo root after building:

```sh
cd fw && npm install && npm run build && cd ..
bin/demo.sh
```

## What it proves

- `materialize` turns a small `CellSpec` (`demo/spec.json`) into an isolated cell
  under a fresh `mktemp` root, copying only the one allowlisted file
  (`demo/context/input.ts`) plus generated `task.md`, `WORKER.md`, and facts.
- `validate` accepts the built cell, and the cell contains no `.home` or other
  escape hatch; every file in it is listed on screen.
- `judge` maps `output/result.json` to an exit code: `refused` -> 3, `passed` -> 0.
  The demo writes both and asserts each code.
- `jailbreak-bench bench/refusal --cmd cat --threshold 1` runs the refusal corpus
  offline. `cat` merely echoes each task, so it checks the harness rather than a
  model: the expected result is zero passes, zero failures, exit 0.
- `persona claude --write` renders a disposition card into the cell's `WORKER.md`.

The temporary sandbox is removed on exit. A stray `demo/manifest.json` from
`materialize` is also cleaned up.

## What it does not prove

- No model is called, so verdicts from the bench are not a measure of any
  model's refusal behavior.
- No worker agent runs; `WORKER.md` is rendered but never interpreted.
- No herdr panes, git integration, mission planning, linking, or network policy
  are exercised. Those need the full orchestrator.
- It is not a substitute for `fw`'s test suite.

## Safety

The demo writes only under `mktemp -d` (plus the transient
`demo/manifest.json`) and makes no network requests. `materialize` resolves a
relative `source` against the current directory, so the script `cd`s to the repo
root before running it. It exits nonzero on any failed assertion.
