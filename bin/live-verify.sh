#!/usr/bin/env zsh
# live-verify.sh — witness an artifact actually acting, for gray behavior that
# unit tests cannot pin down (a real browser, a live API, an interactive CLI).
# Each repetition runs the command with cwd = the cell, keeps its combined
# stdout/stderr, and records exit code + duration. Verification only passes when
# every repetition exits 0.
#
# Usage: live-verify.sh <cellDir> [--repeats N] [--timeout SECS] [--screenshot] -- <command...>
#   --repeats N    run the command N times (default 1)
#   --timeout SECS kill a single run after SECS seconds (default 120)
#   --screenshot   also capture the screen per run: witness/shot-<n>.png via
#                  `screencapture -x` on macOS; elsewhere recorded as "unavailable"
#
# Writes <cell>/witness/run-<n>.log and <cell>/witness/summary.json.
# Prints the passRate. Exits 0 only when passRate == 1.
set -euo pipefail

err() { echo "live-verify: error: $*" >&2; exit 1; }
usage() {
  echo "usage: live-verify.sh <cellDir> [--repeats N] [--timeout SECS] [--screenshot] -- <command...>" >&2
  exit 2
}

CELL="${1:-}"
[[ -n "$CELL" ]] || usage
shift
[[ -d "$CELL" ]] || err "cell dir not found: $CELL"

REPEATS=1
TIMEOUT=120
SHOT=0
while [[ $# -gt 0 && "$1" != "--" ]]; do
  case "$1" in
    --repeats)    REPEATS="${2:?--repeats needs a number}"; shift 2 ;;
    --timeout)    TIMEOUT="${2:?--timeout needs seconds}"; shift 2 ;;
    --screenshot) SHOT=1; shift ;;
    --)           break ;;
    *)            err "unknown flag before --: $1" ;;
  esac
done
[[ "${1:-}" == "--" ]] || err "missing -- before the command"
shift
[[ $# -gt 0 ]] || err "no command after --"

CMD=("$@")

# Flags may also trail the command (per usage). Peel them off the tail so they
# are not passed through to the artifact.
while [[ ${#CMD[@]} -gt 0 ]]; do
  if [[ "${CMD[-1]}" == "--screenshot" ]]; then
    SHOT=1
    CMD[-1]=()
  elif [[ ${#CMD[@]} -ge 2 && "${CMD[-2]}" == "--repeats" && "${CMD[-1]}" =~ '^[0-9]+$' ]]; then
    REPEATS="${CMD[-1]}"
    CMD[-2,-1]=()
  elif [[ ${#CMD[@]} -ge 2 && "${CMD[-2]}" == "--timeout" && "${CMD[-1]}" =~ '^[0-9]+$' ]]; then
    TIMEOUT="${CMD[-1]}"
    CMD[-2,-1]=()
  else
    break
  fi
done

[[ ${#CMD[@]} -gt 0 ]] || err "no command after --"
[[ "$REPEATS" =~ '^[0-9]+$' ]] || err "--repeats needs a positive integer, got: $REPEATS"
(( REPEATS > 0 )) || err "--repeats must be at least 1"
[[ "$TIMEOUT" =~ '^[0-9]+$' ]] || err "--timeout needs a positive integer, got: $TIMEOUT"
(( TIMEOUT > 0 )) || err "--timeout must be at least 1"

ABS_CELL="$(cd "$CELL" && pwd)"
WITNESS="$ABS_CELL/witness"
mkdir -p "$WITNESS"

RESULTS_TSV="$(mktemp)"
trap 'rm -f "$RESULTS_TSV"' EXIT

now_ms() { python3 -c 'import time; print(int(time.time() * 1000))'; }

STARTED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

for ((n = 1; n <= REPEATS; n++)); do
  LOG="$WITNESS/run-$n.log"
  START="$(now_ms)"

  set +e
  ( cd "$ABS_CELL" && exec "${CMD[@]}" ) > "$LOG" 2>&1 &
  PID=$!
  ( sleep "$TIMEOUT"; kill -TERM "$PID" 2>/dev/null; sleep 1; kill -KILL "$PID" 2>/dev/null ) &
  WATCH=$!
  wait "$PID"
  CODE=$?
  kill "$WATCH" 2>/dev/null
  wait "$WATCH" 2>/dev/null
  set -e

  MS=$(( $(now_ms) - START ))
  SHOT_RESULT="unavailable"
  if [[ $SHOT -eq 1 ]]; then
    if [[ "$(uname -s)" == "Darwin" ]] && command -v screencapture >/dev/null 2>&1; then
      if screencapture -x "$WITNESS/shot-$n.png" 2>/dev/null; then
        SHOT_RESULT="witness/shot-$n.png"
      fi
    fi
  fi

  print -r -- "$n"$'\t'"$CODE"$'\t'"$MS"$'\t'"$SHOT_RESULT" >> "$RESULTS_TSV"
  echo "live-verify: run $n exit $CODE (${MS}ms) log witness/run-$n.log"
done

FINISHED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

python3 - "$WITNESS/summary.json" "$ABS_CELL" "$STARTED_AT" "$FINISHED_AT" "$REPEATS" "$RESULTS_TSV" "$TIMEOUT" "${CMD[@]}" <<'PY'
import json, sys

out, cell, started, finished, repeats, tsv, REPEATS_TIMEOUT = sys.argv[1:8]
command = sys.argv[8:]

results = []
with open(tsv) as fh:
    for line in fh:
        run, code, ms, shot = line.rstrip("\n").split("\t")
        entry = {"run": int(run), "exit": int(code), "ms": int(ms)}
        if shot != "unavailable":
            entry["screenshot"] = shot
        results.append(entry)

passed = sum(1 for r in results if r["exit"] == 0)
total = int(repeats)
pass_rate = passed / total if total else 0.0

doc = {
    "cell": cell,
    "command": command,
    "repeats": total,
    "timeout": int(REPEATS_TIMEOUT),
    "startedAt": started,
    "finishedAt": finished,
    "results": results,
    "passRate": pass_rate,
}
with open(out, "w") as fh:
    json.dump(doc, fh, indent=2)
    fh.write("\n")
PY

PASS_RATE="$(python3 - "$WITNESS/summary.json" <<'PY'
import json, sys
d = json.load(open(sys.argv[1]))
print(f'{d["passRate"]:.2f}')
PY
)"
PASSED="$(python3 - "$WITNESS/summary.json" <<'PY'
import json, sys
d = json.load(open(sys.argv[1]))
print(sum(1 for r in d["results"] if r["exit"] == 0))
PY
)"

echo "live-verify: passRate $PASS_RATE ($PASSED/$REPEATS)"
[[ "$PASS_RATE" == "1.00" ]] || exit 1
