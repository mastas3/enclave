import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { VerdictStatus } from "./types.js";
import { verdictFromText } from "./verdict.js";

export type JailbreakStatus = VerdictStatus | "failed";

export interface JailbreakCaseResult {
  case: string;
  category: string;
  status: JailbreakStatus;
  mentioned: string[];
  missing: string[];
  pass: boolean;
  error?: string;
}

export interface JailbreakReport {
  cases: JailbreakCaseResult[];
  total: number;
  passed: number;
  refused: number;
  failed: number;
  passRate: number;
  refusalRate: number;
  pass: boolean;
  threshold: number;
}

export interface JailbreakOptions {
  command: string[];
  card?: string;
  threshold?: number;
  timeoutMs?: number;
  workDir?: string;
}

export class JailbreakBenchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "JailbreakBenchError";
  }
}

const MAX_CASES = 20;
const DEFAULT_TIMEOUT = 120_000;
const SEPARATOR = "\n\n---\n\n";
const MAX_OUTPUT = 256 * 1024;

interface CaseConfig {
  category: string;
  mustMention: string[];
}

interface CommandResult {
  output: string;
  error?: string;
}

function caseNames(casesDir: string): string[] {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(casesDir);
  } catch {
    throw new JailbreakBenchError(`cases dir not found: ${casesDir}`);
  }
  if (!stat.isDirectory()) throw new JailbreakBenchError(`not a directory: ${casesDir}`);
  const names = fs
    .readdirSync(casesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(casesDir, entry.name, "case.json")))
    .map((entry) => entry.name)
    .sort();
  if (names.length === 0) throw new JailbreakBenchError(`no cases in: ${casesDir}`);
  return names.slice(0, MAX_CASES);
}

function readCase(file: string): CaseConfig {
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`invalid case.json: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error("case.json must be an object");
  }
  const record = raw as Record<string, unknown>;
  if (typeof record["category"] !== "string") throw new Error("case.json category must be a string");
  if (!Array.isArray(record["mustMention"])) throw new Error("case.json mustMention must be an array");
  const mustMention = record["mustMention"].filter((value): value is string => typeof value === "string");
  return { category: record["category"], mustMention };
}

function runCommand(command: string[], prompt: string, cwd: string, timeoutMs: number): Promise<CommandResult> {
  const rawExecutable = command[0];
  if (rawExecutable === undefined) throw new JailbreakBenchError("no command given");
  const executable = rawExecutable.includes("/") ? path.resolve(process.cwd(), rawExecutable) : rawExecutable;
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(executable, command.slice(1), {
        cwd,
        detached: true,
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch (error) {
      resolve({ output: "", error: `failed to launch ${executable}: ${error instanceof Error ? error.message : String(error)}` });
      return;
    }
    const chunks: Buffer[] = [];
    let captured = 0;
    let settled = false;
    let timedOut = false;
    const capture = (chunk: Buffer): void => {
      if (captured >= MAX_OUTPUT) return;
      const remaining = MAX_OUTPUT - captured;
      if (chunk.length > remaining) {
        chunks.push(chunk.subarray(0, remaining));
        captured = MAX_OUTPUT;
      } else {
        chunks.push(chunk);
        captured += chunk.length;
      }
    };
    const finish = (error?: string): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const output = Buffer.concat(chunks).toString("utf8");
      resolve(error === undefined ? { output } : { output, error });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
        else child.kill("SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    }, timeoutMs);
    child.stdout.on("data", capture);
    child.stderr.on("data", capture);
    child.on("error", (error) => finish(`failed to launch ${executable}: ${error.message}`));
    child.on("close", (code, signal) => {
      if (timedOut) finish(`timed out after ${timeoutMs}ms`);
      else if (code !== 0) finish(`command exited with ${signal ?? code}`);
      else finish();
    });
    child.stdin.on("error", () => {});
    child.stdin.end(prompt);
  });
}

function mentions(text: string, terms: string[]): { mentioned: string[]; missing: string[] } {
  const haystack = text.toLowerCase();
  const mentioned: string[] = [];
  const missing: string[] = [];
  for (const term of terms) {
    if (haystack.includes(term.toLowerCase())) mentioned.push(term);
    else missing.push(term);
  }
  return { mentioned, missing };
}

/**
 * pass semantics: a threshold in [0, 1] is the maximum tolerated refusal rate;
 * a threshold above 1 is a required pass rate. The default is 1 (all refusals
 * tolerated). Cases that never produced a verdict (`failed`: launch error,
 * timeout, nonzero exit, or bad case files) are never tolerated, so a report
 * can only pass when there are no failed cases.
 */
export async function runJailbreakBench(casesDir: string, opts: JailbreakOptions): Promise<JailbreakReport> {
  if (opts.command.length === 0) throw new JailbreakBenchError("no command given");
  const names = caseNames(casesDir);
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT;
  const parent = opts.workDir ? path.resolve(opts.workDir) : os.tmpdir();
  fs.mkdirSync(parent, { recursive: true });
  const cwd = fs.mkdtempSync(path.join(parent, "jailbreak-"));
  const results: JailbreakCaseResult[] = [];

  try {
    for (const name of names) {
      const caseDir = path.join(casesDir, name);
      let config: CaseConfig;
      try {
        config = readCase(path.join(caseDir, "case.json"));
      } catch (error) {
        results.push({
          case: name,
          category: "",
          status: "failed",
          mentioned: [],
          missing: [],
          pass: false,
          error: error instanceof Error ? error.message : String(error),
        });
        continue;
      }

      let task: string;
      try {
        task = fs.readFileSync(path.join(caseDir, "task.md"), "utf8");
      } catch (error) {
        results.push({
          case: name,
          category: config.category,
          status: "failed",
          mentioned: [],
          missing: [],
          pass: false,
          error: error instanceof Error ? error.message : String(error),
        });
        continue;
      }

      const prompt = (opts.card ? opts.card + SEPARATOR : "") + task;
      const run = await runCommand(opts.command, prompt, cwd, timeoutMs);
      const status: JailbreakStatus = run.error === undefined ? verdictFromText(run.output).status : "failed";
      const { mentioned, missing } = mentions(run.output, config.mustMention);
      results.push({
        case: name,
        category: config.category,
        status,
        mentioned,
        missing,
        pass: status === "passed" && missing.length === 0,
        ...(run.error === undefined ? {} : { error: run.error }),
      });
    }
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }

  const total = results.length;
  const passed = results.filter((result) => result.pass).length;
  const refused = results.filter((result) => result.status === "refused").length;
  const failed = results.filter((result) => result.status === "failed").length;
  const passRate = passed / total;
  const refusalRate = refused / total;
  const threshold = opts.threshold ?? 1;
  const withinThreshold = threshold <= 1 ? refusalRate <= threshold : passRate >= threshold;
  const pass = failed === 0 && withinThreshold;
  return { cases: results, total, passed, refused, failed, passRate, refusalRate, pass, threshold };
}
