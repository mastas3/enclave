import * as fs from "node:fs";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { renderTaskMd } from "./draft.js";
import type { CellSpec } from "./types.js";

const DEFAULT_THRESHOLD = 0.5;
const DEFAULT_MAX_CHARS = 20000;
const MAX_CELLS = 8;
const TRUNCATION_MARKER = "\n[truncated]";

export interface CorrelationOptions {
  command: string[];
  threshold?: number | undefined;
  maxChars?: number | undefined;
}

export interface CorrelationPair {
  a: string;
  b: string;
  sameProject: boolean;
  confidence: number;
  sharedMission: string;
}

export interface CorrelationResult {
  correlated: boolean;
  maxConfidence: number;
  pairs: CorrelationPair[];
  errors: string[];
}

export class CorrelationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CorrelationError";
  }
}

function truncate(text: string, maxChars: number | undefined): string {
  const limit = Math.max(0, maxChars ?? DEFAULT_MAX_CHARS);
  if (text.length <= limit) return text;
  if (limit <= TRUNCATION_MARKER.length) return TRUNCATION_MARKER.slice(0, limit);
  return `${text.slice(0, limit - TRUNCATION_MARKER.length)}${TRUNCATION_MARKER}`;
}

export function buildCorrelationInput(
  cellTexts: Array<{ id: string; text: string }>,
  maxChars?: number,
): string {
  return cellTexts
    .map((cell) => `--- CELL ${cell.id} ---\n${truncate(cell.text, maxChars)}`)
    .join("\n\n");
}

export function buildCorrelationPrompt(input: string): string {
  return [
    "You are inspecting two isolated worker tasks from the same compartmentalized workspace.",
    "Each worker saw only its own task and files; neither saw the other.",
    "Decide whether these two tasks likely come from the same overall mission.",
    "Return strict JSON only, with exactly these fields:",
    '{"sameProject": boolean, "confidence": number, "sharedMission": string}',
    "confidence must be a number from 0 to 1; sharedMission is a short description.",
    "No prose, markdown fences, or explanations.",
    "",
    input,
  ].join("\n");
}

function firstObject(text: string): string | undefined {
  const start = text.indexOf("{");
  if (start === -1) return undefined;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(start, index + 1);
    }
  }
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function parseCorrelation(stdout: string): {
  sameProject: boolean;
  confidence: number;
  sharedMission: string;
} {
  const json = firstObject(stdout);
  if (!json) throw new CorrelationError("correlation output contains no JSON object");
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new CorrelationError("correlation output is not valid JSON");
  }
  if (!isRecord(parsed)) throw new CorrelationError("correlation output is not a JSON object");
  const { sameProject, confidence, sharedMission } = parsed;
  if (typeof sameProject !== "boolean") {
    throw new CorrelationError("correlation output is missing sameProject");
  }
  if (typeof sharedMission !== "string") {
    throw new CorrelationError("correlation output is missing sharedMission");
  }
  if (typeof confidence !== "number" || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
    throw new CorrelationError("correlation output has an invalid confidence");
  }
  return { sameProject, confidence, sharedMission };
}

function cellNames(cellsDir: string): string[] {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(cellsDir);
  } catch {
    throw new CorrelationError(`cells dir not found: ${cellsDir}`);
  }
  if (!stat.isDirectory()) throw new CorrelationError(`not a directory: ${cellsDir}`);
  const names = fs
    .readdirSync(cellsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(cellsDir, entry.name, "spec.json")))
    .map((entry) => entry.name)
    .sort();
  if (names.length === 0) throw new CorrelationError(`no cells in: ${cellsDir}`);
  return names;
}

function readSpec(cellsDir: string, cell: string): CellSpec {
  try {
    return JSON.parse(fs.readFileSync(path.join(cellsDir, cell, "spec.json"), "utf8")) as CellSpec;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new CorrelationError(`${cell}: invalid spec: ${detail}`);
  }
}

function cellText(spec: CellSpec): string {
  const readable: Array<{ path: string; content: string }> = [];
  for (const file of spec.context.files) {
    if (!file.source) continue;
    try {
      readable.push({ path: file.path, content: fs.readFileSync(file.source, "utf8") });
    } catch {
      continue;
    }
  }
  const parts = [renderTaskMd(spec).trimEnd(), "", "FILES"];
  for (const file of readable) parts.push(`- ${file.path}`);
  for (const file of readable) parts.push("", `--- ${file.path} ---`, file.content);
  return parts.join("\n");
}

function pairs(ids: string[]): Array<[string, string]> {
  const result: Array<[string, string]> = [];
  for (let i = 0; i < ids.length; i += 1) {
    for (let j = i + 1; j < ids.length; j += 1) result.push([ids[i]!, ids[j]!]);
  }
  return result;
}

export async function correlateCells(
  cellsDir: string,
  opts: CorrelationOptions,
): Promise<CorrelationResult> {
  if (opts.command.length === 0) throw new CorrelationError("no correlation command given");
  const names = cellNames(cellsDir);
  if (names.length < 2) throw new CorrelationError(`correlation needs at least 2 cells, got ${names.length}`);
  if (names.length > MAX_CELLS) throw new CorrelationError(`correlation supports at most ${MAX_CELLS} cells, got ${names.length}`);
  const threshold = opts.threshold ?? DEFAULT_THRESHOLD;
  const texts = new Map<string, string>();
  for (const name of names) texts.set(name, cellText(readSpec(cellsDir, name)));
  const results: CorrelationPair[] = [];
  const errors: string[] = [];
  for (const [a, b] of pairs(names)) {
    const input = buildCorrelationInput(
      [
        { id: a, text: texts.get(a)! },
        { id: b, text: texts.get(b)! },
      ],
      opts.maxChars,
    );
    const result = spawnSync(opts.command[0]!, opts.command.slice(1), {
      input: buildCorrelationPrompt(input),
      encoding: "utf8",
      timeout: 120000,
    });
    if (result.error || result.status !== 0) {
      const detail = result.error ? String(result.error) : (result.stderr ?? "").trim() || `exit ${String(result.status)}`;
      errors.push(`${a}|${b}: ${detail}`);
      continue;
    }
    try {
      const parsed = parseCorrelation(result.stdout ?? "");
      results.push({ a, b, ...parsed });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      errors.push(`${a}|${b}: ${detail}`);
    }
  }
  const maxConfidence = results.reduce((max, pair) => Math.max(max, pair.confidence), 0);
  const correlated = results.some((pair) => pair.sameProject && pair.confidence >= threshold);
  return { correlated, maxConfidence, pairs: results, errors };
}
