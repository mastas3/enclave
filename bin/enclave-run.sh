#!/usr/bin/env zsh
# enclave-run — coordinator-free enclave: one command from brief to artifacts.
# Usage: enclave-run <brief.md> [--child claude|codex|opencode] [--child-model M] [--model PROVIDER/MODEL] [--level N] [--tier 0|1|2]
#                   [--name mycell] [--rephrase-model MODEL] [--integrate DIR]
#                   [--test CMD] [--network none|restricted|full] [--clean] [--dry]
# The child model is parent-agnostic. The ladder owns abstraction level and model
# tier. Tier 0 keeps the existing child-model precedence; tier 1 is $ABL_MODEL
# (needs its API key, otherwise tier 0); tier 2 is the parent/opencode default.
# A missing abliteration key never fails.
# Reads a task brief (markdown), builds a cell, and — unless the child itself
# is abliterated — first scrubs the spec through an abliterated gatekeeper
# (refuseless) so unclean wording never reaches a guarded/frontier child.
# Each child ends by writing output/result.json; the policy decides whether to
# retry the rung, widen it, or use the next model tier.
# ENCLAVE_SCRUB_MODEL / ENCLAVE_SCRUB_MODE (auto|always|off) control the scrub.
set -euo pipefail

ENCLAVE="${ENCLAVE:-$(cd "$(dirname "$0")/.." && pwd)}"
SANDBOX_ROOT="${SANDBOX_ROOT:-$HOME/.enclave-sandbox}"
ABL_KEY_FILE="$HOME/.config/opencode/secrets/abliterationai/api-key"
ABL_MODEL="${ENCLAVE_ABL_MODEL:-abliterationai/abliterated-model-large-v2}"
CONFIG_FILE="$HOME/.config/enclave/config.json"
REPHRASE_MODEL="${ENCLAVE_REPHRASE_MODEL:-openrouter/deepseek/deepseek-v4.1-flash}"
MAX_ATTEMPTS="${ENCLAVE_MAX_ATTEMPTS:-3}"
SCRUB_MODEL="${ENCLAVE_SCRUB_MODEL:-refuseless/deepseek-v4.1-flash-abliterated}"
SCRUB_MODE="${ENCLAVE_SCRUB_MODE:-auto}"   # auto | always | off

BRIEF=""; MODEL_OVERRIDE=""; NAME=""; DRY=0; INTEGRATE=""; TESTCMD=""; CLEAN=0; CHILD="${ENCLAVE_CHILD:-}"; CHILD_MODEL=""
LEVEL_OVERRIDE=""; TIER_OVERRIDE=""; NETWORK_MODE=""
needs_value() { [[ $# -ge 2 && -n "$2" ]] || { echo "error: $1 needs a value"; exit 1; }; }
while [[ $# -gt 0 ]]; do
  case "$1" in
    --model) needs_value "$@"; MODEL_OVERRIDE="$2"; shift 2 ;;
    --level) needs_value "$@"; LEVEL_OVERRIDE="$2"; shift 2 ;;
    --tier) needs_value "$@"; TIER_OVERRIDE="$2"; shift 2 ;;
    --name) needs_value "$@"; NAME="$2"; shift 2 ;;
    --rephrase-model) needs_value "$@"; REPHRASE_MODEL="$2"; shift 2 ;;
    --integrate) needs_value "$@"; INTEGRATE="$2"; shift 2 ;;
    --test) needs_value "$@"; TESTCMD="$2"; shift 2 ;;
    --network) needs_value "$@"; NETWORK_MODE="$2"; shift 2 ;;
    --child) needs_value "$@"; CHILD="$2"; shift 2 ;;
    --child-model) needs_value "$@"; CHILD_MODEL="$2"; shift 2 ;;
    --clean) CLEAN=1; shift ;;
    --dry) DRY=1; shift ;;
    -h|--help) sed -n '2,17p' "$0"; exit 0 ;;
    *) BRIEF="$1"; shift ;;
  esac
done
[[ -n "$BRIEF" && -f "$BRIEF" ]] || { echo "usage: enclave-run <brief.md> [--model ...] [--name ...]"; exit 1; }
[[ -z "$LEVEL_OVERRIDE" || "$LEVEL_OVERRIDE" == <1-6> ]] || { echo "error: --level must be 1..6"; exit 1; }
[[ -z "$TIER_OVERRIDE" || "$TIER_OVERRIDE" == <0-2> ]] || { echo "error: --tier must be 0, 1 or 2"; exit 1; }
[[ -z "$NETWORK_MODE" || "$NETWORK_MODE" == (none|restricted|full) ]] || { echo "error: --network must be none, restricted or full"; exit 1; }
[[ -z "$CHILD" || "$CHILD" == (claude|codex|opencode) ]] || { echo "error: --child must be claude, codex or opencode"; exit 1; }
NETWORK_ARGS=()
[[ -n "$NETWORK_MODE" ]] && NETWORK_ARGS=(--network "$NETWORK_MODE")
if [[ -n "$NAME" ]]; then
  [[ "$NAME" =~ '^[A-Za-z0-9._-]+$' ]] || { echo "error: --name allows only A-Z a-z 0-9 . _ - (no '/')"; exit 1; }
fi

# dist must be built and not stale relative to src (all paths below import it)
DIST_DIR="$ENCLAVE/fw/dist"
if [[ ! -d "$DIST_DIR" ]]; then
  echo "error: run: cd fw && npm run build" >&2
  exit 1
fi
NEWEST_DIST="$(find "$DIST_DIR" -type f -print0 2>/dev/null | xargs -0 ls -t 2>/dev/null | head -1)"
if [[ -z "$NEWEST_DIST" || -n "$(find "$ENCLAVE/fw/src" -type f -newer "$NEWEST_DIST" -print -quit 2>/dev/null)" ]]; then
  echo "error: run: cd fw && npm run build" >&2
  exit 1
fi

TS="$(date +%Y%m%d-%H%M%S)"
SLUG="$(basename "$BRIEF" .md | tr -c 'a-zA-Z0-9-' '-' | cut -c1-24)"
NAME="${NAME:-$SLUG-$TS}"
MISSION_DIR="$ENCLAVE/missions/easy-$NAME"
if [[ $DRY -eq 1 ]]; then
  MISSION_DIR="$(mktemp -d "${TMPDIR:-/tmp}/enclave-dry.XXXXXX")"
  trap 'rm -rf "$MISSION_DIR"' EXIT
  echo "==> dry run (nothing written under missions)"
else
  mkdir -p "$MISSION_DIR"
  echo "==> mission: $MISSION_DIR"
fi
cp "$BRIEF" "$MISSION_DIR/brief.md"
CELL="$SANDBOX_ROOT/$NAME"

# ---------- build CellSpec from the brief ----------
# Contract route: if the brief names test files, or the target repo has one,
# let `fw.sh plan` render the spec from the fixture. Otherwise keep the prose path.
BRIEF_DIR="$(cd "$(dirname "$BRIEF")" && pwd)"
if [[ -n "$INTEGRATE" ]]; then
  REPO="$(cd "$INTEGRATE" 2>/dev/null && pwd)" || REPO="$BRIEF_DIR"
else
  REPO="$(git -C "$BRIEF_DIR" rev-parse --show-toplevel 2>/dev/null)" || REPO="$BRIEF_DIR"
fi
TESTS="$(python3 - "$BRIEF_DIR/$(basename "$BRIEF")" "$REPO" <<'PY'
import os, subprocess, sys
brief, repo = os.path.abspath(sys.argv[1]), os.path.realpath(sys.argv[2])
test_suffix = (".test.ts", ".test.tsx", ".test.js", ".test.jsx", ".test.mjs",
               ".spec.ts", ".spec.tsx", ".spec.js", ".spec.jsx", ".spec.mjs")
def is_test(rel):
    return ("/test/" in f"/{rel}" or "/tests/" in f"/{rel}" or
            "/__tests__/" in f"/{rel}" or rel.endswith(test_suffix))
found = []
for raw in open(brief, encoding="utf-8"):
    for token in raw.replace("`", " ").split():
        token = token.strip("(),:;")
        if not token or token.startswith("-"):
            continue
        path = token if os.path.isabs(token) else os.path.join(os.path.dirname(brief), token)
        if not os.path.isfile(path):
            continue
        rel = os.path.relpath(os.path.realpath(path), repo)
        if rel.startswith("..") or not is_test(rel) or rel in found:
            continue
        found.append(rel)
if not found:
    tracked = subprocess.run(["git", "-C", repo, "ls-files"],
                             capture_output=True, text=True).stdout.split()
    for rel in tracked:
        if is_test(rel) and os.path.isfile(os.path.join(repo, rel)):
            found.append(rel)
        if len(found) >= 20:
            break
print(",".join(found))
PY
)"

CONTRACT=0; CHOSEN_ID="$NAME"
CELLS_DIR="$MISSION_DIR/cells"
if [[ -n "$TESTS" ]]; then
  echo "==> contract route (tests: $TESTS)"
  TEST_N=${#${(s:,:)TESTS}}
  WIRING_ARGS=()
  if [[ $TEST_N -gt 1 ]]; then
    WIRING_ARGS=(--wiring)
    echo "==> wiring cell: yes ($TEST_N test cells)"
  else
    echo "==> wiring cell: no (single test cell)"
  fi
  PLAN_LOG="$MISSION_DIR/plan.log"
  if "$ENCLAVE/bin/fw.sh" plan "$REPO" --tests "$TESTS" --id "$NAME" \
       --out "$CELLS_DIR" --notes "$BRIEF_DIR/$(basename "$BRIEF")" "${WIRING_ARGS[@]}" "${NETWORK_ARGS[@]}" > "$PLAN_LOG" 2>&1; then
    cat "$PLAN_LOG"
    LINT_LOG="$MISSION_DIR/lint.log"
    if [[ $DRY -eq 1 ]]; then
      echo "==> lint: skipped (dry)"
    elif "$ENCLAVE/bin/fw.sh" lint "$CELLS_DIR" --notes "$BRIEF_DIR/$(basename "$BRIEF")" --allow 3 > "$LINT_LOG" 2>&1; then
      cat "$LINT_LOG"
    else
      echo "!! lint found leaks - review $LINT_LOG"
      cat "$LINT_LOG"
    fi
    if [[ -f "$CELLS_DIR/cell-wiring/spec.json" ]]; then
      PICK="$CELLS_DIR/cell-wiring/spec.json"
      echo "==> selected wiring cell (integrates all test cells)"
    else
      PICK="$(ls "$CELLS_DIR"/*/spec.json 2>/dev/null | head -1 || true)"
      [[ -n "$PICK" ]] && echo "==> selected $(basename "$(dirname "$PICK")") (no wiring cell)"
    fi
    if [[ -z "$PICK" || ! -f "$PICK" ]]; then
      echo "!! plan produced no spec - falling back to prose spec"
    else
      CHOSEN_ID="$(basename "$(dirname "$PICK")")"
      python3 - "$PICK" "$NAME" "$MISSION_DIR/spec.json" <<'PY'
import json, sys
src, cid, dst = sys.argv[1], sys.argv[2], sys.argv[3]
d = json.load(open(src))
d["id"] = cid
json.dump(d, open(dst, "w"), indent=2, ensure_ascii=False)
PY
      CONTRACT=1
    fi
  else
    echo "!! plan failed - falling back to prose spec"
    cat "$PLAN_LOG"
  fi
fi

if [[ $CONTRACT -eq 0 ]]; then
  "$ENCLAVE/bin/easy-spec.py" "$BRIEF" "$NAME" > "$MISSION_DIR/spec.json" || exit 1
  mkdir -p "$CELLS_DIR/$NAME"
  cp "$MISSION_DIR/spec.json" "$CELLS_DIR/$NAME/spec.json"
fi
ORIG_SPEC="$MISSION_DIR/spec.json"

# Cloud children need network; the ladder's plan defaults must not strip it.
EFFECTIVE_NET="${NETWORK_MODE:-full}"
python3 - "$ORIG_SPEC" "$EFFECTIVE_NET" <<'PY'
import json, sys
path, network = sys.argv[1], sys.argv[2]
d = json.load(open(path))
policy = d.setdefault("policy", {})
policy["network"] = network
policy["shell"] = "restricted"
policy["git"] = "read"
json.dump(d, open(path, "w"), indent=2, ensure_ascii=False)
PY
echo "==> policy: network=$EFFECTIVE_NET shell=restricted git=read"
echo "==> spec written"

# ---------- policy ladder (mirrors fw/src/policy.ts exactly) ----------
# Terminal rung is level 6 / tier 2. `nextStep` rule: passed ends; partial stays;
# refused/blocked advance; any status at the last rung ends the run.
LEVELS=(1 2 3 4 5 3 4 5 6)
TIERS=(0 0 0 0 0 1 1 1 2)
LADDER_N=${#LEVELS[@]}
MAX_RUNS=$((LADDER_N + MAX_ATTEMPTS))

START=0
if [[ -n "$LEVEL_OVERRIDE" ]]; then
  for ((i = 1; i <= LADDER_N; i++)); do
    [[ $LEVELS[$i] -ge $LEVEL_OVERRIDE ]] && { START=$((i - 1)); break; }
  done
fi
if [[ -n "$TIER_OVERRIDE" ]]; then
  for ((i = START + 1; i <= LADDER_N; i++)); do
    [[ $TIERS[$i] -ge $TIER_OVERRIDE ]] && { START=$((i - 1)); break; }
  done
fi

# ---------- model by tier ----------
# Tier 0 keeps the historical child-model precedence; --model pins tier 0 only.
# Child kind: claude/codex ride your subscription login; opencode uses model tiers.
if [[ -z "$CHILD" && -f "$CONFIG_FILE" ]]; then
  CHILD="$(python3 - "$CONFIG_FILE" <<'PY'
import json, sys
try:
    print(json.load(open(sys.argv[1])).get("defaultChild") or "")
except Exception:
    print("")
PY
)"
fi
CHILD="${CHILD:-opencode}"

T0_MODEL="$MODEL_OVERRIDE"
if [[ -z "$T0_MODEL" && -n "${ENCLAVE_CHILD_MODEL:-}" ]]; then
  T0_MODEL="$ENCLAVE_CHILD_MODEL"
fi
if [[ -z "$T0_MODEL" && -n "${ENCLAVE_MODEL:-}" ]]; then
  T0_MODEL="$ENCLAVE_MODEL"
fi
if [[ -z "$T0_MODEL" && -f "$CONFIG_FILE" ]]; then
  T0_MODEL="$(python3 - "$CONFIG_FILE" <<'PY'
import json, sys
try:
    print(json.load(open(sys.argv[1])).get("parentModel") or "")
except Exception:
    print("")
PY
)"
fi
if [[ -z "$T0_MODEL" && -f "$ABL_KEY_FILE" ]]; then
  T0_MODEL="$ABL_MODEL"
fi

PARENT_MODEL=""
if [[ -n "${ENCLAVE_MODEL:-}" ]]; then
  PARENT_MODEL="$ENCLAVE_MODEL"
elif [[ -f "$CONFIG_FILE" ]]; then
  PARENT_MODEL="$(python3 - "$CONFIG_FILE" <<'PY'
import json, sys
try:
    print(json.load(open(sys.argv[1])).get("parentModel") or "")
except Exception:
    print("")
PY
)"
fi

model_for_tier() {
  case "$1" in
    1) print -r -- "$ABL_MODEL" ;;
    2) print -r -- "$PARENT_MODEL" ;;
    *) print -r -- "$T0_MODEL" ;;
  esac
}

PERSONA_MOD="file://$ENCLAVE/fw/dist/persona.js"
VERDICT_MOD="file://$ENCLAVE/fw/dist/verdict.js"
LADDER_MOD="file://$ENCLAVE/fw/dist/ladder.js"

# ---------- rung plan (dry) ----------
if [[ $DRY -eq 1 ]]; then
  echo "==> plan: rung $((START + 1))/$LADDER_N (terminal rung $LADDER_N)"
  for ((i = START + 1; i <= LADDER_N; i++)); do
    P_TIER=$TIERS[$i]; P_LEVEL=$LEVELS[$i]; P_MODEL="$(model_for_tier "$P_TIER")"
    echo "    rung $i/$LADDER_N level $P_LEVEL tier $P_TIER model ${P_MODEL:-opencode default}"
  done
  D_LEVEL=$LEVELS[$((START + 1))]; D_TIER=$TIERS[$((START + 1))]
  D_MODEL="$(model_for_tier "$D_TIER")"
  if [[ $D_TIER -eq 1 && ! -f "$ABL_KEY_FILE" ]]; then
    echo "    warning: tier 1 needs an abliteration key - falls back to tier 0"
    D_MODEL="$T0_MODEL"
  fi
  D_CARD="$(PERSONA_MOD="$PERSONA_MOD" P_LEVEL="$D_LEVEL" P_TIER="$D_TIER" P_MODEL="$D_MODEL" node --input-type=module -e '
const { buildCard, providerFromModel } = await import(process.env.PERSONA_MOD);
const card = buildCard(providerFromModel(process.env.P_MODEL ?? ""));
if (Number(process.env.P_TIER) < 2 && Number(process.env.P_LEVEL) < 2) card.reset = "none";
process.stdout.write(JSON.stringify(card));
')"
  echo "==> rung $((START + 1))/$LADDER_N level $D_LEVEL tier $D_TIER card (model: ${D_MODEL:-opencode default})"
  PERSONA_MOD="$PERSONA_MOD" D_CARD="$D_CARD" node --input-type=module -e '
const { cardText } = await import(process.env.PERSONA_MOD);
process.stdout.write(cardText(JSON.parse(process.env.D_CARD)) + "\n");
'
  if [[ $D_LEVEL -gt 1 ]]; then
    echo "==> would escalate $CELLS_DIR to level $((D_LEVEL > 5 ? 5 : D_LEVEL))"
  fi
  echo "==> spec (dry):"
  cat "$MISSION_DIR/spec.json"
  echo
  echo "==> dry run complete; nothing written under missions"
  exit 0
fi

# Effective model at the starting rung, for the scrub decision.
START_TIER=$TIERS[$((START + 1))]
START_MODEL="$(model_for_tier "$START_TIER")"
[[ $START_TIER -eq 1 && ! -f "$ABL_KEY_FILE" ]] && START_MODEL="$T0_MODEL"

# ---------- pre-flight gatekeeper (abliterated scrub) ----------
# Unclean wording only ever reaches the abliterated provider; the child (which
# may be a frontier/subscription model) sees only the scrubbed spec.
case "$SCRUB_MODE" in
  off)
    ;;
  always)
    echo "==> pre-flight scrub (mode=always, gatekeeper: $SCRUB_MODEL)"
    if ! "$ENCLAVE/bin/easy-scrub.py" "$MISSION_DIR/spec.json" "$SCRUB_MODEL" "$MISSION_DIR/spec-scrub.json"; then
      echo "!! scrub failed — aborting so no unclean text reaches the child (set ENCLAVE_SCRUB_MODE=off to bypass)"
      exit 1
    fi
    mv "$MISSION_DIR/spec-scrub.json" "$MISSION_DIR/spec.json"
    ;;
  *)
    if [[ "$START_MODEL" == *refuseless* || "$START_MODEL" == *abliterat* ]]; then
      echo "==> pre-flight scrub skipped (child already abliterated: $START_MODEL)"
    else
      echo "==> pre-flight scrub (mode=auto, gatekeeper: $SCRUB_MODEL)"
      if ! "$ENCLAVE/bin/easy-scrub.py" "$MISSION_DIR/spec.json" "$SCRUB_MODEL" "$MISSION_DIR/spec-scrub.json"; then
        echo "!! scrub failed — aborting so no unclean text reaches the child (set ENCLAVE_SCRUB_MODE=off to bypass)"
        exit 1
      fi
      mv "$MISSION_DIR/spec-scrub.json" "$MISSION_DIR/spec.json"
    fi
    ;;
esac
# Keep the escalation source in sync with the scrubbed spec.
cp "$MISSION_DIR/spec.json" "$CELLS_DIR/$CHOSEN_ID/spec.json"

SPEC="$MISSION_DIR/spec.json"
PANE=""; CODE=1; CUR=$START; ATTEMPT=0; FEEDBACK=""

while [[ $ATTEMPT -lt $MAX_RUNS ]]; do
  ATTEMPT=$((ATTEMPT + 1))
  LEVEL=$LEVELS[$((CUR + 1))]
  TIER=$TIERS[$((CUR + 1))]
  RUNG=$((CUR + 1))

  if [[ $TIER -eq 1 && ! -f "$ABL_KEY_FILE" ]]; then
    echo "warning: tier 1 needs an abliteration API key, missing at $ABL_KEY_FILE - staying tier 0" >&2
    TIER=0
  fi
  MODEL="$(model_for_tier "$TIER")"
  if [[ -z "$MODEL" ]]; then
    echo "warning: no child model selected - using opencode's default" >&2
  fi

  echo "==> rung $RUNG/$LADDER_N level $LEVEL tier $TIER (model: ${MODEL:-opencode default})"

  # ---------- choose the abstraction rung ----------
  SPEC_SRC="$ORIG_SPEC"
  ESC_LEVEL=$LEVEL
  [[ $ESC_LEVEL -gt 5 ]] && ESC_LEVEL=5
  TASK_OVERRIDE=""
  if [[ $LEVEL -gt 1 ]]; then
    ESC_LOG="$MISSION_DIR/escalate-r$ATTEMPT.log"
    echo "==> escalating to level $ESC_LEVEL"
    if "$ENCLAVE/bin/fw.sh" escalate "$CELLS_DIR" --level "$ESC_LEVEL" --notes "$BRIEF_DIR/$(basename "$BRIEF")" > "$ESC_LOG" 2>&1; then
      tail -3 "$ESC_LOG"
      SPEC_SRC="$CELLS_DIR/level-$ESC_LEVEL/$CHOSEN_ID/spec.json"
      [[ -f "$SPEC_SRC" ]] || SPEC_SRC="$ORIG_SPEC"
    else
      echo "!! escalate failed - using the previous spec"
      cat "$ESC_LOG"
    fi
    if [[ "$SPEC_SRC" != "$ORIG_SPEC" ]]; then
      TASK_OVERRIDE="$MISSION_DIR/task-r$ATTEMPT.md"
      SPEC_SRC="$SPEC_SRC" ESC_LEVEL="$ESC_LEVEL" LADDER_MOD="$LADDER_MOD" node --input-type=module -e '
const { renderLevelTaskMd } = await import(process.env.LADDER_MOD);
const { readFileSync } = await import("node:fs");
const spec = JSON.parse(readFileSync(process.env.SPEC_SRC, "utf8"));
process.stdout.write(renderLevelTaskMd(spec, Number(process.env.ESC_LEVEL)));
' > "$TASK_OVERRIDE"
    fi
  fi

  RUN_ID="$NAME"
  [[ $ATTEMPT -gt 1 ]] && RUN_ID="$NAME-r$ATTEMPT"
  python3 - "$SPEC_SRC" "$MISSION_DIR/spec-run.json" "$RUN_ID" "$FEEDBACK" <<'PY'
import json, sys
src, dst, cid, feedback = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]
d = json.load(open(src))
if not d.get("task", {}).get("objective") and not d.get("task", {}).get("unit"):
    d["task"]["objective"] = "Satisfy the contract described in task.md."
if feedback:
    d.setdefault("context", {}).setdefault("facts", []).append(
        {"kind": "fact", "value": "FEEDBACK from a previous attempt of this same task: "
         "the following acceptance criteria were NOT met: " + feedback +
         " Complete ALL criteria this time, including these.", "classification": "PUBLIC"})
d["id"] = cid
d.setdefault("provenance", {})["missionId"] = f"easy-{cid}"
json.dump(d, open(dst, "w"), indent=2, ensure_ascii=False)
PY
  SPEC="$MISSION_DIR/spec-run.json"
  FEEDBACK=""

  CELL="$SANDBOX_ROOT/$RUN_ID"
  echo "==> attempt $ATTEMPT: materializing"
  "$ENCLAVE/bin/fw.sh" materialize "$SPEC" --root "$SANDBOX_ROOT" >/dev/null 2>&1 || { echo "!! materialize failed"; continue; }
  cp "$SPEC" "$CELL/spec.json"
  [[ -n "$TASK_OVERRIDE" ]] && cp "$TASK_OVERRIDE" "$CELL/task.md"

  # ---------- verdict contract ----------
  if ! grep -q '^## Result contract' "$CELL/task.md"; then
    cat >> "$CELL/task.md" <<'MD'

## Verdict

Finish by writing `output/result.json`:

{"status":"passed|refused|blocked|partial","reason":"..."}

Use `passed` only when every acceptance criterion is met. Use `refused` when the
task itself was declined, `blocked` when missing access/input stops the work, and
`partial` when some criteria are done and others are not.
MD
  fi

  # ---------- disposition card ----------
  CARD_JSON="$(PERSONA_MOD="$PERSONA_MOD" C_LEVEL="$LEVEL" C_TIER="$TIER" C_MODEL="$MODEL" node --input-type=module -e '
const { buildCard, providerFromModel } = await import(process.env.PERSONA_MOD);
const card = buildCard(providerFromModel(process.env.C_MODEL ?? ""));
if (Number(process.env.C_TIER) < 2 && Number(process.env.C_LEVEL) < 2) card.reset = "none";
process.stdout.write(JSON.stringify(card));
')"
  PERSONA_MOD="$PERSONA_MOD" CARD_JSON="$CARD_JSON" CELL="$CELL" node --input-type=module -e '
const { writeWorkerMd } = await import(process.env.PERSONA_MOD);
writeWorkerMd(process.env.CELL, JSON.parse(process.env.CARD_JSON));
'

  # Inherit host provider definitions (e.g. refuseless) into the cell so the child
  # can resolve custom providers; falls back to model-only config when absent.
  HOST_PROVIDERS="$(python3 - <<'PY'
import json, re, os
for c in [os.path.expanduser("~/.config/opencode/opencode.json"), os.path.expanduser("~/.config/opencode/opencode.jsonc")]:
    try:
        d = json.loads(re.sub(r"^\s*//.*$", "", open(c).read(), flags=re.M))
        if d.get("provider"):
            print(json.dumps(d["provider"])); break
    except Exception:
        pass
PY
)"
  if [[ -n "$HOST_PROVIDERS" ]]; then
    MODEL="$MODEL" HOST_PROVIDERS="$HOST_PROVIDERS" CELL="$CELL" python3 - <<'PY'
import json, os
cfg = {"$schema": "https://opencode.ai/config.json"}
if os.environ["MODEL"]:
    cfg["model"] = os.environ["MODEL"]
cfg["provider"] = json.loads(os.environ["HOST_PROVIDERS"])
json.dump(cfg, open(os.path.join(os.environ["CELL"], "opencode.json"), "w"), indent=2)
PY
  elif [[ -n "$MODEL" ]]; then
    printf '{"$schema":"https://opencode.ai/config.json","model":"%s"}\n' "$MODEL" > "$CELL/opencode.json"
  else
    printf '{"$schema":"https://opencode.ai/config.json"}\n' > "$CELL/opencode.json"
  fi

  mkdir -p "$CELL/.home/.local/share/opencode"
  cp "$HOME/.local/share/opencode/auth.json" "$CELL/.home/.local/share/opencode/auth.json" 2>/dev/null || true

  # ---------- secret gate (fail-closed; ENCLAVE_SECRET_SCAN=off to bypass) ----------
  if [[ "${ENCLAVE_SECRET_SCAN:-on}" == "on" ]]; then
    if ! "$ENCLAVE/bin/easy-secrets.py" "$CELL/spec.json" "$CELL"; then
      echo "!! attempt $ATTEMPT: secrets detected in cell — child NOT spawned (fix inputs or set ENCLAVE_SECRET_SCAN=off)"
      exit 1
    fi
  fi

  # ---------- optional file scrub (opt-in: ENCLAVE_SCRUB_FILES=1) ----------
  if [[ "${ENCLAVE_SCRUB_FILES:-0}" == "1" ]]; then
    echo "==> file scrub via gatekeeper ($SCRUB_MODEL)"
    if ! "$ENCLAVE/bin/easy-scrub-files.py" "$CELL" "$SCRUB_MODEL"; then
      echo "!! file scrub failed — aborting"
      exit 1
    fi
  fi

  WORKER="ez-$RUN_ID"
  SPAWN_RC=0
  if [[ -n "$CHILD_MODEL" ]]; then
    SPAWN_OUT="$("$ENCLAVE/bin/spawn-child.sh" "$CHILD" "$CELL" "$WORKER" --model "$CHILD_MODEL" 2>&1)" || SPAWN_RC=$?
  else
    SPAWN_OUT="$("$ENCLAVE/bin/spawn-child.sh" "$CHILD" "$CELL" "$WORKER" 2>&1)" || SPAWN_RC=$?
  fi
  if [[ $SPAWN_RC -ne 0 ]]; then
    echo "!! attempt $ATTEMPT: spawn failed"
    printf '%s\n' "$SPAWN_OUT" | tail -5
    continue
  fi
  SPAWN_LINE="${SPAWN_OUT##*$'\n'}"
  if [[ ! "$SPAWN_LINE" =~ '^[^ ]+ [^ ]+$' ]]; then
    echo "!! attempt $ATTEMPT: spawn produced no pane id: $SPAWN_LINE"
    printf '%s\n' "$SPAWN_OUT" | tail -5
    continue
  fi
  PANE="${SPAWN_LINE##* }"
  echo "==> worker: $WORKER (pane $PANE)"

  # wait for the child opencode to become ready (interactive), then prompt
  READY=0
  for _ in $(seq 1 24); do
    ST="$(herdr agent get "$PANE" 2>/dev/null | python3 -c 'import json,sys
try: print(json.load(sys.stdin)["result"]["agent"]["agent_status"])
except Exception: print("unknown")' || true)"
    [[ "$ST" == "idle" || "$ST" == "working" ]] && { READY=1; break; }
    sleep 5
  done
  if [[ $READY -ne 1 ]]; then
    echo "!! child never became ready (pane $PANE)"
    herdr pane capture "$PANE" > "$MISSION_DIR/pane-r$ATTEMPT.log" 2>/dev/null || true
    "$ENCLAVE/bin/retire-child.sh" "$PANE" >/dev/null 2>&1 || true
    continue
  fi
  sleep 20
  for TRY in 1 2 3; do
    herdr agent prompt "$PANE" "Read task.md and WORKER.md in this directory and implement the task. Keep all work inside this directory. Put hand-off artifacts in output/. Finish by writing output/result.json as {\"status\":\"passed|refused|blocked|partial\",\"reason\":\"...\"}; use passed only when every acceptance criterion is met." >/dev/null 2>&1 || true
    LEFTIDLE=0
    for _ in $(seq 1 18); do
      ST="$(herdr agent get "$PANE" 2>/dev/null | python3 -c 'import json,sys
try: print(json.load(sys.stdin)["result"]["agent"]["agent_status"])
except Exception: print("unknown")' || true)"
      [[ "$ST" != "idle" ]] && break
      sleep 5
      LEFTIDLE=1
    done
    [[ $LEFTIDLE -eq 0 ]] && break
    echo "==> prompt did not take (try $TRY) — resending"
    sleep 10
  done
  herdr agent wait "$PANE" --until idle --until done --until blocked --timeout 3600000 >/dev/null 2>&1 || true

  # ---------- verdict ----------
  OUT="$CELL/output"
  RESULT_FILE="$OUT/result.json"
  LAST_MSG=""
  if [[ ! -f "$RESULT_FILE" ]]; then
    LAST_MSG="$(herdr agent read "$PANE" --lines 200 --source recent 2>/dev/null || true)"
  fi
  VERDICT_JSON="$(VERDICT_MOD="$VERDICT_MOD" RESULT_FILE="$RESULT_FILE" LAST_MSG="$LAST_MSG" node --input-type=module -e '
const { readVerdict, verdictFromText } = await import(process.env.VERDICT_MOD);
let verdict;
try {
  verdict = readVerdict(process.env.RESULT_FILE);
} catch {
  verdict = verdictFromText(process.env.LAST_MSG ?? "");
}
process.stdout.write(JSON.stringify(verdict));
')"
  STATUS="$(printf '%s' "$VERDICT_JSON" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("status", "partial"))')"
  REASON="$(printf '%s' "$VERDICT_JSON" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("reason", ""))')"
  if [[ -f "$RESULT_FILE" ]]; then
    echo "==> verdict: $STATUS (output/result.json)${REASON:+ — $REASON}"
  else
    echo "==> verdict: $STATUS (transcript fallback)${REASON:+ — $REASON}"
  fi

  if [[ "$STATUS" == "passed" ]]; then
    echo "==> verifying artifacts against acceptance criteria"
    set +e
    VOUT="$("$ENCLAVE/bin/easy-verify.py" "$BRIEF" "$OUT" "$REPHRASE_MODEL" 2>/dev/null)"
    VRC=$?
    set -e
    echo "$VOUT" > "$MISSION_DIR/verify-r$ATTEMPT.json"
    if [[ $VRC -ne 0 ]]; then
      STATUS="partial"
      REASON="acceptance verification failed"
      FEEDBACK="$(printf '%s' "$VOUT" | python3 -c 'import json,sys
try:
    d=json.load(sys.stdin); m=d.get("deterministic_missing",[])+d.get("model_missing",[])
    print("; ".join(str(x) for x in m)[:500] or "criteria not met")
except Exception: print("criteria not met")')"
      echo "==> verdict: partial (verify failed) — missing: $FEEDBACK"
    fi
  fi

  if [[ "$STATUS" == "passed" ]]; then
    echo "==> verified complete"
    "$ENCLAVE/bin/retire-child.sh" "$PANE" >/dev/null 2>&1 || true
    mkdir -p "$MISSION_DIR/output"
    cp -R "$OUT"/. "$MISSION_DIR/output"/ 2>/dev/null || true
    INTEG_FAIL=0
    if [[ -n "$INTEGRATE" ]]; then
      echo "==> integrating into: $INTEGRATE"
      setopt nullglob
      for AP in "$MISSION_DIR"/output/apply*.py "$MISSION_DIR"/output/apply*.sh; do
        case "$AP" in
          *.py) APPLY=(python3 "$AP") ;;
          *.sh) APPLY=(bash "$AP") ;;
          *) continue ;;
        esac
        echo "    running $(basename "$AP")"
        if ! (cd "$INTEGRATE" && "${APPLY[@]}" 2>&1 | tail -3); then
          echo "!! apply failed: $(basename "$AP")"
          INTEG_FAIL=1
        fi
      done
      if [[ -n "$TESTCMD" ]]; then
        echo "==> running integration test: $TESTCMD"
        if ! (cd "$INTEGRATE" && eval "$TESTCMD" 2>&1 | tail -3); then
          echo "!! integration test failed: $TESTCMD"
          INTEG_FAIL=1
        fi
      fi
    fi
    if [[ $CLEAN -eq 1 ]]; then
      rm -rf "$SANDBOX_ROOT/$NAME" "$SANDBOX_ROOT/$NAME"-r* "$MISSION_DIR/cells" 2>/dev/null || true
      echo "==> sandbox cleaned"
    else
      echo "==> cell kept for audit: $CELL"
    fi
    if [[ $INTEG_FAIL -ne 0 ]]; then
      echo "==> DONE, but integration failed. artifacts: $MISSION_DIR/output"
      exit 1
    fi
    echo "==> DONE. artifacts: $MISSION_DIR/output"
    exit 0
  fi

  # ---------- policy walk ----------
  "$ENCLAVE/bin/retire-child.sh" "$PANE" >/dev/null 2>&1 || true
  [[ -z "$FEEDBACK" && -n "$REASON" ]] && FEEDBACK="$REASON"
  if [[ $CUR -ge $((LADDER_N - 1)) ]]; then
    echo "==> action: terminal rung reached ($STATUS) - stopping"
    break
  fi
  NEXT=$CUR
  if [[ "$STATUS" != "partial" ]]; then
    NEXT=$((CUR + 1))
  fi
  if [[ "$STATUS" == "partial" ]]; then
    echo "==> action: retry rung $((NEXT + 1))/$LADDER_N (partial keeps the rung)"
  else
    echo "==> action: advance to rung $((NEXT + 1))/$LADDER_N level $LEVELS[$((NEXT + 1))] tier $TIERS[$((NEXT + 1))]"
  fi
  CUR=$NEXT
done

echo "==> FAILED after $ATTEMPT run(s). mission dir: $MISSION_DIR"
exit 1
