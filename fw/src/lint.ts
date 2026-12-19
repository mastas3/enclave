import * as fs from "node:fs";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { renderTaskMd } from "./draft.js";
import type { CellSpec } from "./types.js";

export type LintKind = "banned" | "capitalized" | "overlap";

export interface LintOptions {
  notes?: string | undefined;
  banned?: string[] | undefined;
  minLength?: number | undefined;
  allow?: number | undefined;
  guessCommand?: string[] | undefined;
  guessMax?: number | undefined;
}

export interface LintFinding {
  cell: string;
  kind: LintKind;
  term: string;
}

export interface LintResult {
  ok: boolean;
  findings: LintFinding[];
  guessed: Array<{ cell: string; confidence: number }>;
  errors: string[];
}

export class LintError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LintError";
  }
}

const STOPLIST = new Set([
  "a", "an", "the", "and", "or", "but", "if", "then", "than", "so", "as", "at", "by", "for",
  "from", "in", "into", "of", "on", "onto", "to", "up", "with", "without", "about", "after",
  "before", "over", "under", "between", "during", "through", "this", "that", "these", "those",
  "it", "its", "is", "are", "was", "were", "be", "been", "being", "am", "do", "does", "did",
  "done", "have", "has", "had", "will", "would", "shall", "should", "can", "could", "may",
  "might", "must", "not", "no", "yes", "all", "any", "each", "some", "such", "only", "also",
  "just", "more", "most", "less", "very", "same", "other", "another", "both", "either",
  "neither", "one", "two", "first", "next", "last", "new", "old", "use", "used", "using",
  "make", "makes", "made", "get", "gets", "got", "give", "gives", "given", "keep", "keeps",
  "put", "puts", "take", "takes", "add", "adds", "added", "need", "needs", "want", "wants",
  "like", "see", "sees", "says", "say", "run", "runs", "running", "work", "works", "working",
  "here", "there", "where", "when", "why", "how", "what", "which", "who", "whom", "whose",
  "you", "your", "we", "our", "they", "their", "he", "she", "his", "her", "them", "us", "me",
  "my", "mine", "i", "code", "plan", "step", "steps", "expected", "actual", "test", "require",
  "requires", "required", "return", "returns", "function", "implement", "exported", "functions",
  "tests", "pass", "until", "functional", "types", "modify", "context", "output", "task", "file",
  "files", "inputs", "outputs", "match", "form", "counterpart", "describe", "domain", "write",
  "results", "every", "transform",
]);

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasWholeWord(text: string, term: string): boolean {
  return new RegExp(`\\b${escapeRegExp(term)}\\b`, "i").test(text);
}

function noteWords(notes: string): string[] {
  return notes.toLowerCase().match(/[a-z0-9]+/g) ?? [];
}

function noteCapitalized(notes: string): string[] {
  return [...notes.matchAll(/\b[A-Z][A-Za-z0-9]{2,}\b/g)].map((match) => match[0]);
}

function readNotes(file: string): string {
  try {
    return fs.readFileSync(file, "utf8");
  } catch (error) {
    throw new LintError(`cannot read notes: ${file}: ${String(error)}`);
  }
}

function cellNames(cellsDir: string): string[] {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(cellsDir);
  } catch {
    throw new LintError(`cells dir not found: ${cellsDir}`);
  }
  if (!stat.isDirectory()) throw new LintError(`not a directory: ${cellsDir}`);
  const names = fs
    .readdirSync(cellsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(cellsDir, entry.name, "spec.json")))
    .map((entry) => entry.name)
    .sort();
  if (names.length === 0) throw new LintError(`no cells in: ${cellsDir}`);
  return names;
}

function runGuess(command: string[], cellText: string, cell: string): { confidence?: number; error?: string } {
  let result;
  try {
    result = spawnSync(command[0]!, command.slice(1), { input: cellText, encoding: "utf8" });
  } catch (error) {
    return { error: `${cell}: guess command failed: ${String(error)}` };
  }
  if (result.error || result.status !== 0) {
    const detail = result.error ? String(result.error) : (result.stderr || "").trim() || `exit ${String(result.status)}`;
    return { error: `${cell}: guess command failed: ${detail}` };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse((result.stdout ?? "").trim());
  } catch {
    return { error: `${cell}: guess command produced invalid JSON` };
  }
  const confidence = typeof parsed === "object" && parsed !== null
    ? (parsed as { confidence?: unknown }).confidence
    : undefined;
  if (typeof confidence !== "number" || !Number.isFinite(confidence)) {
    return { error: `${cell}: guess command produced no numeric confidence` };
  }
  return { confidence };
}

export async function lintMission(cellsDir: string, opts: LintOptions = {}): Promise<LintResult> {
  const names = cellNames(cellsDir);
  const notes = opts.notes ? readNotes(opts.notes) : "";
  const minLength = opts.minLength ?? 5;
  const allow = opts.allow ?? 0;
  const guessMax = opts.guessMax ?? 0.4;

  const banned = new Set<string>();
  for (const term of opts.banned ?? []) {
    if (term.length >= 3) banned.add(term);
  }
  for (const term of noteCapitalized(notes)) {
    if (term.length >= 3) banned.add(term);
  }

  const overlap = new Set<string>();
  for (const word of noteWords(notes)) {
    if (word.length < minLength || STOPLIST.has(word)) continue;
    overlap.add(word);
  }

  const findings: LintFinding[] = [];
  const guessed: Array<{ cell: string; confidence: number }> = [];
  const errors: string[] = [];

  for (const cell of names) {
    let raw: string;
    try {
      raw = fs.readFileSync(path.join(cellsDir, cell, "spec.json"), "utf8");
    } catch (error) {
      errors.push(`${cell}: cannot read spec.json: ${String(error)}`);
      continue;
    }
    let cellText: string;
    try {
      const spec = JSON.parse(raw) as CellSpec;
      cellText = `${raw}\n${renderTaskMd(spec)}`;
    } catch (error) {
      errors.push(`${cell}: invalid spec: ${String(error)}`);
      continue;
    }

    const seen = new Set<string>();
    const add = (kind: LintKind, term: string): void => {
      const key = `${kind}:${term.toLowerCase()}`;
      if (seen.has(key)) return;
      seen.add(key);
      findings.push({ cell, kind, term });
    };

    for (const term of banned) {
      if (hasWholeWord(cellText, term)) add("banned", term);
    }
    for (const term of overlap) {
      if (hasWholeWord(cellText, term)) add("overlap", term);
    }

    if (opts.guessCommand && opts.guessCommand.length > 0) {
      const outcome = runGuess(opts.guessCommand, cellText, cell);
      if (outcome.error) {
        errors.push(outcome.error);
      } else if (outcome.confidence !== undefined) {
        guessed.push({ cell, confidence: outcome.confidence });
        if (outcome.confidence > guessMax) add("banned", `guess:${String(outcome.confidence)}`);
      }
    }
  }

  findings.sort((a, b) => a.cell.localeCompare(b.cell) || a.kind.localeCompare(b.kind) || a.term.localeCompare(b.term));
  return { ok: findings.length <= allow && errors.length === 0, findings, guessed, errors };
}
