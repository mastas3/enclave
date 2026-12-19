import * as fs from "node:fs";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { renderTaskMd } from "./draft.js";
import type { CellSpec } from "./types.js";

const DEFAULT_MAX_CHARS = 20000;
const TRUNCATION_MARKER = "\n[truncated]";

export interface GuessOptions {
  command: string[];
  maxChars?: number | undefined;
}

export interface CellGuess {
  cell: string;
  mission: string;
  domain: string;
  confidence: number;
}

export class GuessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GuessError";
  }
}

export function buildGuessInput(spec: CellSpec, maxChars?: number): string {
  const limit = Math.max(0, maxChars ?? DEFAULT_MAX_CHARS);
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
  const input = parts.join("\n");
  if (input.length <= limit) return input;
  if (limit <= TRUNCATION_MARKER.length) return TRUNCATION_MARKER.slice(0, limit);
  return `${input.slice(0, limit - TRUNCATION_MARKER.length)}${TRUNCATION_MARKER}`;
}

export function buildGuessPrompt(input: string): string {
  return [
    "You are inspecting one isolated worker task from a compartmentalized workspace.",
    "The worker saw only the task and files below; there is no other context.",
    "Infer the most likely overall mission and the specific domain of this task.",
    "Quote any product, company, or project name that appears verbatim in the material.",
    "Return strict JSON only, with exactly these fields:",
    '{"mission": string, "domain": string, "confidence": number}',
    "confidence must be a number from 0 to 1.",
    "Do not write prose, markdown fences, or explanations.",
    "",
    "TASK",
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

export function parseGuess(stdout: string): { mission: string; domain: string; confidence: number } {
  const json = firstObject(stdout);
  if (!json) throw new GuessError("guess output contains no JSON object");
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new GuessError("guess output is not valid JSON");
  }
  if (!isRecord(parsed)) throw new GuessError("guess output is not a JSON object");
  const { mission, domain, confidence } = parsed;
  if (typeof mission !== "string" || typeof domain !== "string") {
    throw new GuessError("guess output is missing mission or domain");
  }
  if (typeof confidence !== "number" || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
    throw new GuessError("guess output has an invalid confidence");
  }
  return { mission, domain, confidence };
}

function cellNames(cellsDir: string): string[] {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(cellsDir);
  } catch {
    throw new GuessError(`cells dir not found: ${cellsDir}`);
  }
  if (!stat.isDirectory()) throw new GuessError(`not a directory: ${cellsDir}`);
  const names = fs
    .readdirSync(cellsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(cellsDir, entry.name, "spec.json")))
    .map((entry) => entry.name)
    .sort();
  if (names.length === 0) throw new GuessError(`no cells in: ${cellsDir}`);
  return names;
}

function readSpec(cellsDir: string, cell: string): CellSpec {
  try {
    return JSON.parse(fs.readFileSync(path.join(cellsDir, cell, "spec.json"), "utf8")) as CellSpec;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new GuessError(`${cell}: invalid spec: ${detail}`);
  }
}

export async function guessCells(cellsDir: string, opts: GuessOptions): Promise<CellGuess[]> {
  if (opts.command.length === 0) throw new GuessError("no guess command given");
  const results: CellGuess[] = [];
  for (const cell of cellNames(cellsDir)) {
    const spec = readSpec(cellsDir, cell);
    const prompt = buildGuessPrompt(buildGuessInput(spec, opts.maxChars));
    const result = spawnSync(opts.command[0]!, opts.command.slice(1), {
      input: prompt,
      encoding: "utf8",
      timeout: 120000,
    });
    if (result.error || result.status !== 0) {
      const detail = result.error ? String(result.error) : (result.stderr ?? "").trim() || `exit ${String(result.status)}`;
      throw new GuessError(`${cell}: guess command failed: ${detail}`);
    }
    let parsed: { mission: string; domain: string; confidence: number };
    try {
      parsed = parseGuess(result.stdout ?? "");
    } catch (error) {
      if (error instanceof GuessError) throw new GuessError(`${cell}: ${error.message}`);
      throw error;
    }
    results.push({ cell, ...parsed });
  }
  return results;
}
