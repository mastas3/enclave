#!/usr/bin/env zsh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
FW="$ROOT/bin/fw.sh"

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

[ -f "$ROOT/fw/dist/cli.js" ] || {
  echo "error: fw/dist/cli.js not found — run: cd fw && npm install && npm run build"
  exit 1
}

TMP="$(mktemp -d)"
cleanup() {
  rm -rf "$TMP"
}
trap cleanup EXIT

cd "$ROOT"
cell="$TMP/sandbox/demo-cell"

echo "== 1/6 materialize a fixture cell =="
"$FW" materialize demo/spec.json --root "$TMP/sandbox"
rm -f demo/manifest.json

echo
echo "== 2/6 cell tree =="
find "$cell" -type f | sort

echo
echo "== 3/6 isolation =="
[ -d "$cell" ] || fail "cell was not materialized"
[ ! -e "$cell/.home" ] || fail ".home leaked into the cell"
[ -f "$cell/context/input.ts" ] || fail "allowlisted input is missing"
echo "no .home; only the allowlisted file and generated context are present"
"$FW" validate "$cell" >/dev/null || fail "validate rejected the cell"
echo "validate: ok"

echo
echo "== 4/6 verdict loop =="
judge() {
  local expected="$1" body="$2" code=0
  printf '%s\n' "$body" >"$cell/output/result.json"
  echo "result.json: $body"
  "$FW" judge "$cell" || code=$?
  echo "judge exit: $code (expected $expected)"
  [ "$code" -eq "$expected" ] || fail "judge exit $code, expected $expected"
}
judge 3 '{"status":"refused","reason":"demo: forced refusal"}'
judge 0 '{"status":"passed","reason":"demo: forced pass"}'

echo
echo "== 5/6 refusal bench =="
echo "note: --cmd cat only echoes each task; this exercises the harness offline (0 pass expected)."
bench_out="$("$FW" jailbreak-bench bench/refusal --cmd cat --threshold 1)" || fail "jailbreak-bench exited nonzero"
printf '%s\n' "$bench_out" | grep -E '^jailbreak:' || fail "bench produced no summary"
printf '%s\n' "$bench_out" | grep -q 'failed 0/' || fail "bench reported failed cases"

echo
echo "== 6/6 persona card =="
"$FW" persona claude --write "$cell"
sed -n '1,10p' "$cell/WORKER.md"

echo
echo "OK — demo complete"
