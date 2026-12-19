#!/usr/bin/env zsh
# enclave-session — interactive one-shot enclave session for Rook/herdr.
# Opens, reads the task as a pasted/typed line (Rook delivers the first
# message as terminal input), runs the coordinator-free enclave, and leaves
# the shell open on success so the terminal view stays watchable.
#
# Usage (interactive):  enclave-session
#   then type/paste the task on one line and press Enter.
# Flags: --model openrouter/<id>   child model (default deepseek-v4.1-flash)

ENCLAVE="${ENCLAVE:-$(cd "$(dirname "$0")/.." && pwd)}"
MODEL="${ENCLAVE_CHILD_MODEL:-openrouter/deepseek/deepseek-v4.1-flash}"
NAME=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --model) MODEL="$2"; shift 2 ;;
    --name) NAME="$2"; shift 2 ;;
    *) shift ;;
  esac
done

clear 2>/dev/null || true
print "\033[1;35m════════ ENCLAVE SESSION ════════\033[0m"
print "coordinator-free · child model: \033[1m${MODEL}\033[0m"
print "Type or paste the task (one line, then Enter)."
print "The task runs fully isolated; artifacts land in the mission folder."
print "\033[2mTip: write it neutrally — the retry ladder adds abstraction if the child refuses.\033[0m"
print -n "\033[1m» task: \033[0m"
read -r TASK
[[ -n "${TASK:-}" ]] || { print "no task given — bye."; return 0 2>/dev/null || exit 0; }

TS="$(date +%Y%m%d-%H%M%S)"
BRIEF="/tmp/enclave-session-$TS.md"
{
  print "# Session task $TS"
  print
  print "## Objective"
  print "$TASK"
  print
  print "## Acceptance"
  print "- The objective is fully implemented as described."
  print "- All work stays inside the cell; artifacts go to output/."
} > "$BRIEF"

print "\033[2mbrief: $BRIEF\033[0m"
"$ENCLAVE/bin/enclave-run.sh" "$BRIEF" --model "$MODEL" ${NAME:+--name "$NAME"}
print "\033[1;35m════════ session complete ════════\033[0m"
