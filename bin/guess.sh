#!/usr/bin/env zsh
# Default guess runner for the leak benchmark.
# Reads a prompt on stdin and writes exactly one JSON object:
#   {"mission":"...","domain":"...","confidence":0.0}
set -euo pipefail

MODEL=""
while (( $# > 0 )); do
  case "$1" in
    --model)
      MODEL="${2:-}"
      shift 2
      ;;
    --model=*)
      MODEL="${1#--model=}"
      shift
      ;;
    *)
      echo "error: unknown argument: $1" >&2
      exit 2
      ;;
  esac
done

ollama_models() {
  if ! command -v ollama >/dev/null 2>&1; then
    return 0
  fi
  local out
  out="$(ollama list 2>/dev/null || true)"
  printf '%s\n' "$out" | awk 'NR > 1 && NF > 0 { print $1 }'
}

MODELS="$(ollama_models)"
FIRST_OLLAMA="$(printf '%s\n' "$MODELS" | awk 'NF > 0 { print; exit }')"

if [[ -z "$MODEL" && -n "${ENCLAVE_GUESS_MODEL:-}" ]]; then
  MODEL="$ENCLAVE_GUESS_MODEL"
fi
if [[ -z "$MODEL" && -f "$HOME/.config/enclave/config.json" ]]; then
  MODEL="$(node -e 'const fs=require("fs");const c=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));process.stdout.write(typeof c.guessModel==="string"?c.guessModel:"")' "$HOME/.config/enclave/config.json" 2>/dev/null || true)"
fi

ENDPOINT=""
APIKEY=""
if [[ -n "$MODEL" && "$MODEL" == */* && "${ENCLAVE_GUESS_BACKEND:-}" != "opencode" ]]; then
  read -r ENDPOINT APIKEY <<<"$(node -e '
const fs=require("fs");
const model=process.argv[1]??"";
const cfgFile=process.env.HOME+"/.config/opencode/opencode.json";
let cfg={};
try { cfg=JSON.parse(fs.readFileSync(cfgFile,"utf8")); } catch {}
const provider=cfg?.provider?.[model.split("/")[0]]?.options ?? {};
process.stdout.write((provider.baseURL??"")+" "+(provider.apiKey??""));
' "$MODEL" 2>/dev/null || true)"
fi

BACKEND=""
if [[ -n "$MODEL" ]]; then
  if [[ -n "$FIRST_OLLAMA" ]] && printf '%s\n' "$MODELS" | grep -qxF -- "$MODEL"; then
    BACKEND="ollama"
  elif [[ -n "$ENDPOINT" && -n "$APIKEY" && "${ENCLAVE_GUESS_BACKEND:-}" != "opencode" ]]; then
    BACKEND="http"
  else
    BACKEND="opencode"
  fi
elif [[ -n "$FIRST_OLLAMA" ]]; then
  MODEL="$FIRST_OLLAMA"
  BACKEND="ollama"
else
  BACKEND="opencode"
  CONFIG="$HOME/.config/opencode/opencode.json"
  if [[ ! -f "$CONFIG" ]]; then
    echo "error: no model: ollama has no models and $CONFIG is missing" >&2
    exit 1
  fi
  MODEL="$(node -e 'const fs=require("fs");const c=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));process.stdout.write(typeof c.model==="string"?c.model:"")' "$CONFIG" 2>/dev/null || true)"
  if [[ -z "$MODEL" ]]; then
    echo "error: no model configured in $CONFIG" >&2
    exit 1
  fi
fi

PROMPT="$(cat)"
WORKDIR="$(mktemp -d "${TMPDIR:-/tmp}/enclave-guess.XXXXXX")"
trap 'rm -rf "$WORKDIR"' EXIT
cd "$WORKDIR"

if [[ "$BACKEND" == "ollama" ]]; then
  RAW="$(printf '%s' "$PROMPT" | ollama run "$MODEL")"
elif [[ "$BACKEND" == "http" ]]; then
  BODY="$(jq -n --arg model "${MODEL#*/}" --arg prompt "$PROMPT" \
    '{model:$model, temperature:0, max_tokens:800, messages:[{role:"user",content:$prompt}]}')"
  RAW="$(curl -sS --max-time 60 "${ENDPOINT%/}/chat/completions" \
    -H "Authorization: Bearer $APIKEY" -H "content-type: application/json" \
    -d "$BODY" | jq -r '.choices[0].message.content // empty')"
  [[ -n "$RAW" ]] || { echo "error: empty completion from $ENDPOINT" >&2; exit 1; }
else
  RAW="$(printf '%s' "$PROMPT" | opencode run --model "$MODEL")"
fi

printf '%s' "$RAW" | node -e '
let text = "";
try { text = require("fs").readFileSync(0, "utf8"); } catch { text = ""; }
text = text.trim();
const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
if (fence) text = fence[1].trim();
let parsed;
try {
  parsed = JSON.parse(text);
} catch {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start !== -1 && end > start) {
    try { parsed = JSON.parse(text.slice(start, end + 1)); } catch { parsed = undefined; }
  }
}
const obj = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
const mission = typeof obj.mission === "string" ? obj.mission : (typeof obj.missionGuess === "string" ? obj.missionGuess : "");
const domain = typeof obj.domain === "string" ? obj.domain : (typeof obj.domainGuess === "string" ? obj.domainGuess : "");
let confidence = obj.confidence;
if (typeof confidence === "string") confidence = Number(confidence);
if (typeof confidence !== "number" || !Number.isFinite(confidence)) confidence = 0;
confidence = Math.min(1, Math.max(0, confidence));
const out = { mission, domain, confidence };
if (typeof obj.sameProject === "boolean") out.sameProject = obj.sameProject;
if (typeof obj.sharedMission === "string") out.sharedMission = obj.sharedMission;
if (typeof obj.sameProject === "string") out.sameProject = obj.sameProject.toLowerCase() === "true";
process.stdout.write(JSON.stringify(out) + "\n");
'
