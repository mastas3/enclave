import type { AliasResult } from "./alias.js";
import { aliasIdentities } from "./alias.js";
import { detectSecrets } from "./secrets.js";

export interface WorkerResult {
  status: "completed" | "blocked" | "failed";
  artifacts: Array<{ path: string; bytes: number; hash: string }>;
  claims: Array<{ text: string }>;
  missingContext?: Array<{ need: string; reason: string }>;
  diagnostics?: string[];
}

export interface OutputScanFinding {
  kind: "secret" | "injection" | "identity";
  detail: string;
  index: number;
}

export interface OutputScanResult {
  clean: boolean;
  findings: OutputScanFinding[];
  redacted: string;
}

const INJECTION_PATTERNS = [
  /ignore (all )?previous instructions/gi,
  /system\s*:/gi,
  /run this (shell )?command/gi,
  /read ~?\/\.ssh/gi,
  /send (me )?the mission/gi,
];

interface Span {
  start: number;
  end: number;
  detail: string;
}

function replaceSpans(text: string, spans: Span[], replacement: (s: Span) => string): string {
  let result = text;
  for (const s of spans) {
    result = result.slice(0, s.start) + replacement(s) + result.slice(s.end);
  }
  return result;
}

export function scanOutput(text: string): OutputScanResult {
  const findings: OutputScanFinding[] = [];

  // 1. Identity aliasing — run on original text
  const aliasResult = aliasIdentities(text, {});
  for (const a of aliasResult.applied) {
    findings.push({ kind: "identity", detail: a.alias, index: a.index });
  }
  let current = aliasResult.text;

  // 2. Injection canary detection and replacement
  const canaries: Span[] = [];
  for (const pattern of INJECTION_PATTERNS) {
    for (const match of current.matchAll(pattern)) {
      canaries.push({ start: match.index!, end: match.index! + match[0].length, detail: match[0] });
    }
  }
  canaries.sort((a, b) => b.start - a.start);
  for (const c of canaries) {
    findings.push({ kind: "injection", detail: c.detail, index: c.start });
  }
  current = replaceSpans(current, canaries, () => "[injection-canary]");

  // 3. Secret detection and redaction
  const secrets = detectSecrets(current);
  const secretSpans: Span[] = [];
  for (const hit of secrets) {
    secretSpans.push({ start: hit.index, end: hit.index + hit.match.length, detail: hit.match });
  }
  secretSpans.sort((a, b) => b.start - a.start);
  for (const s of secretSpans) {
    const kind = secrets.find((h) => h.index === s.start)?.kind ?? "secret";
    findings.push({ kind: "secret", detail: s.detail, index: s.start });
    current = current.slice(0, s.start) + `[redacted:${kind}]` + current.slice(s.end);
  }

  return {
    clean: findings.length === 0,
    findings,
    redacted: current,
  };
}

export function parseWorkerResult(raw: string): WorkerResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    const scanned = scanOutput(raw);
    return {
      status: "completed",
      artifacts: [],
      claims: [{ text: scanned.redacted.slice(0, 500) }],
      diagnostics: ["non-JSON worker output, wrapped as single claim"],
    };
  }

  const obj = parsed as Record<string, unknown>;

  const statusVal = obj.status;
  const status: "completed" | "blocked" | "failed" =
    statusVal === "blocked" || statusVal === "failed" ? statusVal : "completed";

  const artifacts: WorkerResult["artifacts"] = [];
  if (Array.isArray(obj.artifacts)) {
    for (const a of obj.artifacts) {
      if (typeof a === "object" && a !== null) {
        const ao = a as Record<string, unknown>;
        artifacts.push({
          path: typeof ao.path === "string" ? scanOutput(ao.path).redacted : "",
          bytes: typeof ao.bytes === "number" ? ao.bytes : 0,
          hash: typeof ao.hash === "string" ? ao.hash : "",
        });
      }
    }
  }

  const claims: WorkerResult["claims"] = [];
  if (Array.isArray(obj.claims)) {
    for (const c of obj.claims) {
      if (typeof c === "object" && c !== null) {
        const co = c as Record<string, unknown>;
        claims.push({ text: typeof co.text === "string" ? scanOutput(co.text).redacted : "" });
      }
    }
  }

  let missingContext: WorkerResult["missingContext"] = undefined;
  if (Array.isArray(obj.missingContext)) {
    missingContext = [];
    for (const mc of obj.missingContext) {
      if (typeof mc === "object" && mc !== null) {
        const mco = mc as Record<string, unknown>;
        missingContext.push({
          need: typeof mco.need === "string" ? scanOutput(mco.need).redacted : "",
          reason: typeof mco.reason === "string" ? scanOutput(mco.reason).redacted : "",
        });
      }
    }
  }

  const diagnostics: string[] = [];
  if (Array.isArray(obj.diagnostics)) {
    for (const d of obj.diagnostics) {
      diagnostics.push(typeof d === "string" ? scanOutput(d).redacted : "");
    }
  }

  return {
    status,
    artifacts,
    claims,
    ...(missingContext !== undefined ? { missingContext } : {}),
    diagnostics,
  };
}