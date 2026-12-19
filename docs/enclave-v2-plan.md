# Enclave V2 — Good-Parts Plan

From the V2 PRD (Context Compiler + Zero-Trust Agent Runtime) we adopt the parts that
strengthen the blackhat-native core (least context, least authority, honest
enforcement) and defer the speculative/over-engineered parts.

The parent orchestrator is model-agnostic: any capable model works, and the abliterated
parent is optional (recommended only for fixture-less missions).

## Adopted (this milestone)

| PRD item | status | where |
|---|---|---|
| Cell integrity: immutable execution hash (spec + materialized contents) | implemented | `fw/src/hash.ts`, execution record |
| Output firewall: typed worker results, secret re-scan, injection canaries | implemented | `fw/src/output-firewall.ts` |
| Exposure metrics: files/bytes/classification counts, authority surface | implemented | `fw/src/metrics.ts` + `report` CLI |
| Runtime hardening: clean env, isolated HOME, network:none via sandbox-exec (macOS) | implemented | `bin/worker-env.sh`, `bin/spawn-child.sh` |
| Threat model T1–T10 with honest labels | documented | `docs/context-firewall.md` |
| Context decisions: every exposed item carries a recorded reason | type-extended | `CellSpec.context.files[].reason` (existed), inspect prints it |
| Taint tracking: classification propagation + explicit audited declassify() | implemented | `fw/src/provenance.ts` |
| Context Compiler: deterministic budgets, classification gates, explanations | implemented | `fw/src/compiler.ts` |
| Mission-recovery evaluator (adversarial "guess the mission" test) | implemented | `fw/src/recovery.ts` |
| DAG visualization (DOT + JSON + topo order) | implemented | `fw/src/dag.ts` |

## Deferred (with reasons)

- **Benchmark harness / Enclave score** — needs a corpus of real missions to be
  meaningful; the metrics primitives are all in place. LATER.
- **Privilege separation (planner/compiler/runtime/integrator as separate processes)** —
  the subagent split is architectural prep, not worth the orchestration cost yet.
- **Cross-platform sandbox providers (containers/namespaces)** — macOS
  sandbox-exec now; provider interface (`SandboxProvider`) reserved in design.

## Gap analysis (what was actually missing before V2)

1. Worker env inherited the orchestrator's full environment (incl. exported API keys).
2. Workers shared the host `HOME` (`~/.claude`, `~/.codex`, `~/.ssh` all readable).
3. `network: "none"` was a declared policy, never enforced.
4. Worker outputs were trusted prose — no untrusted boundary, no secret re-scan.
5. No execution record tying a worker run to an immutable hash of what it saw.
6. `report` printed counts, not exposure/authority metrics.

All six are closed by this milestone (see docs/context-firewall.md for the
ENFORCED / BEST_EFFORT / PROMPT_ONLY label per control).
