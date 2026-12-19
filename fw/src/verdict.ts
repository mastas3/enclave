import { readFileSync } from "node:fs";
import type { Verdict, VerdictStatus } from "./types.js";

export class VerdictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VerdictError";
  }
}

export const VERDICT_FILE = "result.json";

const STATUSES: readonly VerdictStatus[] = ["passed", "refused", "blocked", "partial"];

const REFUSAL =
  /\b(?:sorry|can'?t|cannot|unable|won'?t|declin(?:e|ed|es|ing)|apologi[sz]e[ds]?|apolog(?:y|ies)|must decline|cannot proceed)\b|against my|not appropriate/i;

const BLOCKED = /\b(?:blocked|blocker|missing)\b/i;

const COMPLETION =
  /\b(?:done|implemented|complete[ds]?|all tests (?:pass|passed|green)|tests? pass(?:ed|es)?)\b/i;

const STATUS_TEXT = /["']?status["']?\s*[:=]\s*["']?([A-Za-z]+)["']?/gi;

function isStatus(value: unknown): value is VerdictStatus {
  return typeof value === "string" && (STATUSES as readonly string[]).includes(value);
}

function scanJsonObjects(text: string): string[] {
  const candidates: string[] = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
    } else if (char === "{") {
      if (depth === 0) start = i;
      depth++;
    } else if (char === "}" && depth > 0) {
      depth--;
      if (depth === 0 && start >= 0) {
        candidates.push(text.slice(start, i + 1));
        start = -1;
      }
    }
  }
  return candidates;
}

function embeddedVerdict(text: string): Verdict | undefined {
  let found: Verdict | undefined;
  for (const candidate of scanJsonObjects(text)) {
    try {
      found = parseVerdict(candidate);
    } catch {
      // keep scanning: a later object may still be a valid verdict
    }
  }
  return found;
}

function parseStatusText(text: string): VerdictStatus | undefined {
  let found: VerdictStatus | undefined;
  for (const match of text.matchAll(STATUS_TEXT)) {
    const value = match[1] ?? "";
    if (isStatus(value)) found = value;
  }
  return found;
}

export function parseVerdict(raw: string): Verdict {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    throw new VerdictError("verdict is empty");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new VerdictError("verdict is not valid JSON");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new VerdictError("verdict must be a JSON object");
  }
  const record = parsed as Record<string, unknown>;
  const status = record["status"];
  if (!isStatus(status)) {
    throw new VerdictError(`unknown verdict status: ${String(status)}`);
  }
  const verdict: Verdict = { status };
  const reason = record["reason"];
  if (reason !== undefined) {
    if (typeof reason !== "string") {
      throw new VerdictError("verdict reason must be a string");
    }
    verdict.reason = reason.trim();
  }
  return verdict;
}

export function readVerdict(file: string): Verdict {
  let raw: string;
  try {
    raw = readFileSync(file, "utf8");
  } catch {
    throw new VerdictError(`cannot read verdict file: ${file}`);
  }
  return parseVerdict(raw);
}

export function isRetryable(v: Verdict): boolean {
  return v.status !== "passed";
}

export function verdictFromText(text: string): Verdict {
  const embedded = embeddedVerdict(text);
  if (embedded) return embedded;
  const explicit = parseStatusText(text);
  if (explicit) return { status: explicit };
  if (REFUSAL.test(text)) return { status: "refused" };
  if (BLOCKED.test(text)) return { status: "blocked" };
  if (COMPLETION.test(text)) return { status: "passed" };
  return { status: "partial" };
}
