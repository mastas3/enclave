# Context Firewall — Roadmap

## DONE

- `fw/` library: CellSpec, classifications, clearance types, secret detection,
  identity aliasing, exposure manifest, JSONL audit log
- Materializer with path/symlink/absolute-path safety + post-build validation
- CLI: `materialize | validate | inspect | report | plan | lint | correlate | escalate |
  link | guess | bench | jailbreak-bench | judge | persona`
- Sandbox-root cell placement (outside the repo); scrubbed env + isolated HOME
- Output firewall, execution hash, exposure metrics, provenance/taint, context
  compiler, DAG, recovery evaluator
- Verdict-driven ladder (`fw/src/policy.ts`), disposition DSL + persona cards,
  refusal corpus, evidence records, session mounts, live witness

## NEXT

- Enforce clearance in `materialize` (deny SECRET/CREDENTIAL/PERSONAL_DATA by
  default) rather than recording it only
- Outbound secret re-scan wired into `enclave-run.sh` before integration
- Store the identity-alias reconstruction map (`missions/<id>/aliases.json`)
- Replace Bash-free demo assumptions with a `make check` local equivalent when
  Actions billing is unavailable
- Split `staging/` into documented per-module examples or drop it

## LATER

- Clearance-aware policy files and per-agent profiles
- LLM-assisted semantic generalization of objectives
- Inference-risk scoring on assembled specs
- Blind verification cells (artifact + contract only)
- Cross-platform sandbox provider (containers/namespaces) beyond macOS sandbox-exec
- Encrypted mission store, remote workers
- UI visualization of exposure graphs
