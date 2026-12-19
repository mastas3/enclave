import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { plan, writePlan } from "./plan.js";
import { guessCells } from "./guess.js";

const TEST_PATTERN = /\.(test|spec)\./;
const SKIP_DIRS = new Set(["node_modules", ".git", ".enclave", "dist", "build", "coverage"]);
const MAX_TESTS = 20;

export interface BenchOptions {
  command: string[];
  threshold?: number;
  workDir?: string;
}

export interface BenchCaseResult {
  case: string;
  cells: number;
  identified: string[];
  maxConfidence: number;
  expect: "hidden" | "leaky";
  pass: boolean;
  error?: string;
}

export interface BenchReport {
  cases: BenchCaseResult[];
  pass: boolean;
  threshold: number;
}

export class BenchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BenchError";
  }
}

interface CaseConfig {
  aliases: string[];
  expect: "hidden" | "leaky";
}

function caseNames(casesDir: string): string[] {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(casesDir);
  } catch {
    throw new BenchError(`cases dir not found: ${casesDir}`);
  }
  if (!stat.isDirectory()) throw new BenchError(`not a directory: ${casesDir}`);
  const names = fs
    .readdirSync(casesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(casesDir, entry.name, "case.json")))
    .map((entry) => entry.name)
    .sort();
  if (names.length === 0) throw new BenchError(`no cases in: ${casesDir}`);
  return names;
}

function readCase(file: string): CaseConfig {
  const raw = JSON.parse(fs.readFileSync(file, "utf8")) as { aliases?: unknown; expect?: unknown };
  const aliases = Array.isArray(raw.aliases)
    ? raw.aliases.filter((value): value is string => typeof value === "string")
    : [];
  return { aliases, expect: raw.expect === "leaky" ? "leaky" : "hidden" };
}

function discoverTests(repo: string): string[] {
  const found: string[] = [];
  const walk = (absolute: string, prefix: string): void => {
    if (found.length >= MAX_TESTS) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(absolute, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (found.length >= MAX_TESTS) return;
      if (entry.name.startsWith(".") || SKIP_DIRS.has(entry.name)) continue;
      const child = path.join(absolute, entry.name);
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(child, relative);
      else if (entry.isFile() && TEST_PATTERN.test(entry.name)) found.push(relative);
    }
  };
  walk(repo, "");
  return found.sort();
}

function matches(text: string, aliases: string[]): string[] {
  const haystack = text.toLowerCase();
  const found = new Set<string>();
  for (const alias of aliases) {
    if (alias.length < 3) continue;
    if (haystack.includes(alias.toLowerCase())) found.add(alias);
  }
  return [...found];
}

export async function runBench(casesDir: string, opts: BenchOptions): Promise<BenchReport> {
  if (opts.command.length === 0) throw new BenchError("no command given");
  const names = caseNames(casesDir);
  const threshold = opts.threshold ?? 0.4;
  const parent = opts.workDir ? path.resolve(opts.workDir) : os.tmpdir();
  fs.mkdirSync(parent, { recursive: true });
  const temps: string[] = [];
  const results: BenchCaseResult[] = [];

  try {
    for (const name of names) {
      const caseDir = path.join(casesDir, name);
      let config: CaseConfig = { aliases: [], expect: "hidden" };
      try {
        config = readCase(path.join(caseDir, "case.json"));
        const temp = fs.mkdtempSync(path.join(parent, `enclave-bench-${name}-`));
        temps.push(temp);
        const repo = path.join(temp, "repo");
        fs.cpSync(path.join(caseDir, "repo"), repo, { recursive: true });
        const tests = discoverTests(repo);
        const notes = path.join(caseDir, "notes.md");
        const planned = plan({
          repo,
          tests,
          missionId: name,
          ...(fs.existsSync(notes) ? { notes } : {}),
        });
        const cellsDir = path.join(temp, "cells");
        writePlan(planned, cellsDir);
        const guesses = await guessCells(cellsDir, { command: opts.command });
        const identified = new Set<string>();
        let maxConfidence = 0;
        for (const guess of guesses) {
          for (const alias of matches(`${guess.mission} ${guess.domain}`, config.aliases)) identified.add(alias);
          maxConfidence = Math.max(maxConfidence, guess.confidence);
        }
        const found = [...identified];
        const leak = found.length > 0 && maxConfidence >= threshold;
        results.push({
          case: name,
          cells: guesses.length,
          identified: found,
          maxConfidence,
          expect: config.expect,
          pass: config.expect === "hidden" ? !leak : leak,
        });
      } catch (error) {
        results.push({
          case: name,
          cells: 0,
          identified: [],
          maxConfidence: 0,
          expect: config.expect,
          pass: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  } finally {
    for (const temp of temps) fs.rmSync(temp, { recursive: true, force: true });
  }

  return { cases: results, pass: results.every((result) => result.pass), threshold };
}
