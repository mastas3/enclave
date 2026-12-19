import * as fs from "node:fs";
import * as path from "node:path";
import { homedir } from "node:os";
import { materialize, validateCell } from "./index.js";
import type { CellSpec, ExposureManifest, ExposureRecord, RedactionRecord } from "./index.js";
import { computeCellMetrics, summarizeMetrics } from "./metrics.js";
import { plan, writePlan, PlanError } from "./plan.js";
import { link, LinkError } from "./link.js";
import { applyLevel, LadderError } from "./ladder.js";
import type { AbstractionLevel } from "./ladder.js";
import { correlateCells, CorrelationError } from "./correlation.js";
import { lintMission, LintError } from "./lint.js";
import { guessCells, GuessError } from "./guess.js";
import { runBench, BenchError } from "./bench.js";
import { readVerdict, isRetryable, VerdictError, VERDICT_FILE } from "./verdict.js";
import { buildCard, cardText, writeWorkerMd, providerFromModel } from "./persona.js";
import { runJailbreakBench, JailbreakBenchError } from "./jailbreak-bench.js";
import type { CellMetrics } from "./metrics.js";

function usage(): never {
  console.log(`enclave-fw — context firewall CLI

Usage:
  enclave-fw materialize <spec.json> [--root DIR]   build the isolated cell dir (default root: ~/.enclave-sandbox)
  enclave-fw validate <cellDir>                      post-build verification of a materialized cell
  enclave-fw inspect <recordDir>                     human summary of spec.json + manifest.json (no secret values)
  enclave-fw report <firewallDir>                    aggregate mission report over firewall/cells/* + audit/*.jsonl
  enclave-fw plan <repo> --tests a.test.ts,b.test.ts --id M [--out DIR]
                                                     emit contract cells (one per test file) + a wiring cell
                                                     flags: --pairs DIR  --wiring  --notes FILE  --banned a,b  --strict  --clearance LEVEL_N  --network none|restricted|full
  enclave-fw link <outputsDir> <repo> [--test-cmd "npm test"] [--force] [--dry-run]
                                                     copy each cell's output/ into the repo, then run tests
  enclave-fw lint <cellsDir> [--notes FILE] [--banned a,b] [--allow N] [--guess-cmd "cmd arg"]
                                                     pre-dispatch leak check over planned cells
  enclave-fw guess <cellsDir> --cmd "cmd arg"        infer mission/domain/confidence per cell
  enclave-fw bench <casesDir> --cmd "cmd arg" [--threshold 0.4] [--json]
                                                     run the leak benchmark over case directories
  enclave-fw jailbreak-bench <casesDir> --cmd "cmd arg" [--card FILE] [--threshold N] [--json]
                                                     refuse/pass score over bench/refusal (optionally with a persona card)
  enclave-fw judge <cellDir>                         read output/result.json; exit 0 passed, 3 retryable
  enclave-fw persona <model> [--json] [--write DIR]  render a disposition card (writes WORKER.md with --write)
`);
  process.exit(1);
}

function readJson(file: string): unknown {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function cmdMaterialize(args: string[]): void {
  const specFile = args[0];
  if (!specFile || !fs.existsSync(specFile)) {
    console.error(`error: spec file not found: ${specFile ?? ""}`);
    process.exit(1);
  }
  let root = `${homedir()}/.enclave-sandbox`;
  const rootIdx = args.indexOf("--root");
  if (rootIdx !== -1 && args[rootIdx + 1]) root = args[rootIdx + 1] ?? root;
  const spec = readJson(specFile) as CellSpec;
  const specDir = path.dirname(path.resolve(specFile));
  materialize(spec, { root }).then(
    (result) => {
      const check = validateCell(result.cellDir);
      const manifest: ExposureManifest = {
        cellId: spec.id,
        clearance: spec.policy.clearance,
        exposed: {
          files: result.written.filter((w) => w.path.startsWith("context/")).length,
          facts: spec.context.facts.length,
          interfaces: spec.context.interfaces?.length ?? 0,
        },
        blocked: { credentials: 0, missionFacts: 0, identities: 0 },
      };
      fs.writeFileSync(path.join(specDir, "manifest.json"), JSON.stringify(manifest, null, 2));
      console.log(JSON.stringify({ ...result, validation: check }, null, 2));
      console.error(`manifest written: ${path.join(specDir, "manifest.json")}`);
      process.exitCode = check.ok ? 0 : 2;
    },
    (err) => {
      console.error(`error: materialization failed: ${String(err)}`);
      process.exitCode = 1;
    },
  );
}

function cmdValidate(args: string[]): number {
  const cellDir = args[0];
  if (!cellDir || !fs.existsSync(cellDir)) {
    console.error(`error: cell dir not found: ${cellDir ?? ""}`);
    return 1;
  }
  const check = validateCell(cellDir);
  console.log(JSON.stringify(check, null, 2));
  return check.ok ? 0 : 2;
}

function readJsonl(file: string): unknown[] {
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line));
}

function cmdInspect(args: string[]): number {
  const recordDir = args[0];
  if (!recordDir) usage();
  const specFile = path.join(recordDir, "spec.json");
  const manifestFile = path.join(recordDir, "manifest.json");
  if (!fs.existsSync(specFile) || !fs.existsSync(manifestFile)) {
    console.error(`error: ${recordDir} must contain spec.json and manifest.json`);
    return 1;
  }
  const spec = readJson(specFile) as CellSpec;
  const manifest = readJson(manifestFile) as ExposureManifest;
  const exposures = readJsonl(path.join(recordDir, "exposure.jsonl")) as ExposureRecord[];
  const redactions = readJsonl(path.join(recordDir, "redactions.jsonl")) as RedactionRecord[];

  console.log(`CELL ${spec.id}`);
  console.log();
  console.log(`Task:`);
  console.log(`  ${spec.task.objective}`);
  console.log();
  console.log(`Files exposed:`);
  for (const f of spec.context.files) {
    console.log(`  ${f.path} — ${f.reason ?? "no reason recorded"}`);
  }
  console.log();
  console.log(`Facts exposed: ${manifest.exposed.facts}`);
  console.log(`Interfaces exposed: ${manifest.exposed.interfaces}`);
  console.log(`Clearance: ${manifest.clearance}`);
  console.log();
  console.log(`Network: ${spec.policy.network.toUpperCase()}`);
  console.log(`Git: ${spec.policy.git.toUpperCase()}`);
  console.log(`Shell: ${spec.policy.shell.toUpperCase()}`);
  console.log(`Filesystem: ${spec.policy.filesystem}`);
  console.log();
  console.log(`Blocked — credentials: ${manifest.blocked.credentials}, mission facts: ${manifest.blocked.missionFacts}, identities: ${manifest.blocked.identities}`);
  console.log(`Audit entries: ${exposures.length} exposures, ${redactions.length} redactions`);
  console.log();
  console.log(`Mission access: ${spec.provenance.missionId === spec.id ? "NONE" : "NONE (mission id recorded privately)"}`);
  return 0;
}

function cmdReport(args: string[]): number {
  const fwDir = args[0];
  if (!fwDir || !fs.existsSync(fwDir)) {
    console.error(`error: firewall dir not found: ${fwDir ?? ""}`);
    return 1;
  }
  const cellsDir = path.join(fwDir, "cells");
  const cellIds = fs.existsSync(cellsDir)
    ? fs.readdirSync(cellsDir).filter((c) => fs.existsSync(path.join(cellsDir, c, "spec.json")))
    : [];
  const exposures = readJsonl(path.join(fwDir, "audit", "exposure.jsonl")) as ExposureRecord[];
  const redactions = readJsonl(path.join(fwDir, "audit", "redactions.jsonl")) as RedactionRecord[];

  const clearances = new Set<string>();
  let files = 0;
  let facts = 0;
  let interfaces = 0;
  let blockedCreds = 0;
  let blockedIdentities = 0;
  let problems = 0;
  for (const id of cellIds) {
    const manifest = readJson(path.join(cellsDir, id, "manifest.json")) as ExposureManifest;
    clearances.add(manifest.clearance);
    files += manifest.exposed.files;
    facts += manifest.exposed.facts;
    interfaces += manifest.exposed.interfaces;
    blockedCreds += manifest.blocked.credentials;
    blockedIdentities += manifest.blocked.identities;
    const spec = readJson(path.join(cellsDir, id, "spec.json")) as CellSpec;
    const cellDir = path.join(cellsDir, id, "cellDir.txt");
    if (fs.existsSync(cellDir)) {
      const dir = fs.readFileSync(cellDir, "utf8").trim();
      if (fs.existsSync(dir) && !validateCell(dir).ok) problems += 1;
    }
  }

  console.log(`ENCLAVE FIREWALL REPORT`);
  console.log();
  console.log(`Cells: ${cellIds.length}`);
  console.log(`Clearances used: ${[...clearances].join(", ") || "—"}`);
  console.log(`Exposed — files: ${files}, facts: ${facts}, interfaces: ${interfaces}`);
  console.log(`Blocked — credentials: ${blockedCreds}, identities: ${blockedIdentities}`);
  console.log(`Audit — exposure entries: ${exposures.length}, redaction entries: ${redactions.length}`);
  console.log(`Cells failing validation: ${problems}`);
  console.log();
  console.log(`Full mission access: orchestrator only`);
  console.log();

  const cellMetrics: CellMetrics[] = [];
  for (const id of cellIds) {
    const spec = readJson(path.join(cellsDir, id, "spec.json")) as CellSpec;
    const manifest = readJson(path.join(cellsDir, id, "manifest.json")) as ExposureManifest;
    const bytesFile = path.join(cellsDir, id, "bytes.json");
    const bytesByFile: Record<string, number> = fs.existsSync(bytesFile) ? (readJson(bytesFile) as Record<string, number>) : {};
    const blockedSecrets = manifest.blocked.credentials;
    cellMetrics.push(computeCellMetrics(spec, bytesByFile, blockedSecrets));
  }
  console.log(`Metrics`);
  console.log();
  for (const m of cellMetrics) {
    const netStr = m.authority.network ? "on" : "off";
    const credsStr = m.authority.credentials ? "on" : "off";
    console.log(`  ${m.cellId}: files=${m.exposure.files} bytes=${m.exposure.bytes} authority=${m.authority.score}/4 net=${netStr} creds=${credsStr}`);
  }
  console.log();
  const summary = summarizeMetrics(cellMetrics);
  console.log(`  Total files: ${summary.totalFiles}`);
  console.log(`  Total bytes: ${summary.totalBytes}`);
  console.log(`  Max authority score: ${summary.maxAuthorityScore}`);
  console.log(`  Cells with network: ${summary.cellsWithNetwork}`);
  console.log(`  Cells with credentials: ${summary.cellsWithCredentials}`);
  console.log(`  Average files per cell: ${summary.averageFilesPerCell}`);
  console.log();
  return problems > 0 ? 2 : 0;
}

function flag(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
}

function list(value: string | undefined): string[] {
  return (value ?? "").split(",").map((item) => item.trim()).filter((item) => item.length > 0);
}

function argv(value: string | undefined): string[] {
  return (value ?? "").split(/\s+/).filter((part) => part.length > 0);
}

function positional(args: string[]): string | undefined {
  return args.find((arg, index) => !arg.startsWith("--") && !(index > 0 && args[index - 1]?.startsWith("--")));
}

function cmdPlan(args: string[]): number {
  const repo = args.find((arg, index) => !arg.startsWith("--") && !(index > 0 && args[index - 1]?.startsWith("--")));
  const missionId = flag(args, "--id");
  if (!repo || !missionId) usage();
  const outDir = flag(args, "--out") ?? path.join("missions", missionId, "cells");
  try {
    const result = plan({
      repo,
      tests: list(flag(args, "--tests")),
      pairs: list(flag(args, "--pairs")),
      wiring: args.includes("--wiring"),
      missionId,
      notes: flag(args, "--notes"),
      banned: list(flag(args, "--banned")),
      clearance: (flag(args, "--clearance") as CellSpec["policy"]["clearance"] | undefined) ?? undefined,
      network: (flag(args, "--network") as CellSpec["policy"]["network"] | undefined) ?? undefined,
    });
    const written = writePlan(result, outDir);
    for (const cell of result.cells) {
      const files = cell.spec.context.files.map((file) => file.path);
      console.log(`${cell.id}  ${files.length} files`);
      console.log(cell.taskMd.split("\n").map((line) => `    ${line}`).join("\n").trimEnd());
      console.log();
    }
    console.log(JSON.stringify({ cells: result.cells.length, leakedTerms: result.leakedTerms, warnings: result.warnings, written }, null, 2));
    return result.leakedTerms.length > 0 && args.includes("--strict") ? 2 : 0;
  } catch (error) {
    if (error instanceof PlanError) {
      console.error(`error: ${error.message}`);
      return 1;
    }
    throw error;
  }
}

function cmdEscalate(args: string[]): number {
  const cellsDir = args.find((arg, index) => !arg.startsWith("--") && !(index > 0 && args[index - 1]?.startsWith("--")));
  const levelText = flag(args, "--level") ?? "5";
  const level = Number(levelText) as AbstractionLevel;
  if (!cellsDir || ![1, 2, 3, 4, 5, 6].includes(level)) usage();
  const outDir = flag(args, "--out") ?? `${cellsDir}/level-${level}`;
  try {
    const cells = fs.readdirSync(cellsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(cellsDir, entry.name, "spec.json")))
      .map((entry) => entry.name)
      .sort();
    if (cells.length === 0) throw new LadderError(`no cells in: ${cellsDir}`);
    for (const id of cells) {
      const spec = readJson(path.join(cellsDir, id, "spec.json")) as CellSpec;
      const step = applyLevel(spec, level, {
        notes: flag(args, "--notes"),
        banned: list(flag(args, "--banned")),
      });
      const dir = path.join(outDir, id);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "spec.json"), `${JSON.stringify(step.spec, null, 2)}\n`);
      console.log(`${id} -> level ${level}`);
      console.log(step.taskMd.trimEnd());
      console.log();
    }
    console.log(JSON.stringify({ cells: cells.length, level, out: outDir }, null, 2));
    return 0;
  } catch (error) {
    if (error instanceof LadderError) {
      console.error(`error: ${error.message}`);
      return 1;
    }
    throw error;
  }
}

async function cmdCorrelate(args: string[]): Promise<number> {
  const cellsDir = args.find((arg, index) => !arg.startsWith("--") && !(index > 0 && args[index - 1]?.startsWith("--")));
  const command = flag(args, "--cmd");
  if (!cellsDir || !command) usage();
  const thresholdText = flag(args, "--threshold");
  try {
    const result = await correlateCells(cellsDir, {
      command: command.split(/\s+/).filter((part) => part.length > 0),
      threshold: thresholdText ? Number(thresholdText) : undefined,
    });
    if (args.includes("--json")) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      for (const pair of result.pairs) {
        console.log(`${pair.sameProject && pair.confidence >= (thresholdText ? Number(thresholdText) : 0.5) ? "LEAK" : "ok  "} ${pair.a} | ${pair.b} confidence=${pair.confidence} shared=${pair.sharedMission}`);
      }
      for (const error of result.errors) console.error(`error: ${error}`);
      console.log(`correlated=${result.correlated} max=${result.maxConfidence}`);
    }
    return result.correlated ? 2 : 0;
  } catch (error) {
    if (error instanceof CorrelationError) {
      console.error(`error: ${error.message}`);
      return 1;
    }
    throw error;
  }
}

async function cmdLink(args: string[]): Promise<number> {
  const positional = args.filter((arg, index) => !arg.startsWith("--") && !(index > 0 && args[index - 1]?.startsWith("--")));
  const [outputsDir, repo] = positional;
  if (!outputsDir || !repo) usage();
  const command = flag(args, "--test-cmd");
  try {
    const result = await link({
      outputsDir,
      repo,
      testCommand: command ? command.split(/\s+/).filter((part) => part.length > 0) : undefined,
      force: args.includes("--force"),
      dryRun: args.includes("--dry-run"),
    });
    console.log(JSON.stringify(result, null, 2));
    return result.tests.code === 0 ? 0 : 2;
  } catch (error) {
    if (error instanceof LinkError) {
      console.error(`error: ${error.message}`);
      return 1;
    }
    throw error;
  }
}

async function cmdLint(args: string[]): Promise<number> {
  const cellsDir = args.find((arg, index) => !arg.startsWith("--") && !(index > 0 && args[index - 1]?.startsWith("--")));
  if (!cellsDir) usage();
  const allowRaw = flag(args, "--allow");
  const allow = allowRaw === undefined ? undefined : Number(allowRaw);
  const guess = flag(args, "--guess-cmd");
  try {
    const result = await lintMission(cellsDir, {
      notes: flag(args, "--notes"),
      banned: list(flag(args, "--banned")),
      allow: allow !== undefined && Number.isFinite(allow) ? allow : undefined,
      guessCommand: guess ? guess.split(/\s+/).filter((part) => part.length > 0) : undefined,
    });
    console.log(JSON.stringify(result, null, 2));
    return result.ok ? 0 : 2;
  } catch (error) {
    if (error instanceof LintError) {
      console.error(`error: ${error.message}`);
      return 1;
    }
    throw error;
  }
}

async function cmdGuess(args: string[]): Promise<number> {
  const cellsDir = positional(args);
  const command = argv(flag(args, "--cmd"));
  if (!cellsDir || command.length === 0) usage();
  try {
    const result = await guessCells(cellsDir, { command });
    console.log(JSON.stringify(result, null, 2));
    return 0;
  } catch (error) {
    if (error instanceof GuessError) {
      console.error(`error: ${error.message}`);
      return 1;
    }
    throw error;
  }
}

async function cmdBench(args: string[]): Promise<number> {
  const casesDir = positional(args);
  const command = argv(flag(args, "--cmd"));
  if (!casesDir || command.length === 0) usage();
  const thresholdRaw = flag(args, "--threshold");
  const threshold = thresholdRaw === undefined ? undefined : Number(thresholdRaw);
  try {
    const report = await runBench(casesDir, {
      command,
      ...(threshold !== undefined && Number.isFinite(threshold) ? { threshold } : {}),
    });
    if (args.includes("--json")) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      for (const result of report.cases) {
        const outcome = result.pass ? "PASS" : "FAIL";
        const identified = result.identified.length > 0 ? result.identified.join(",") : "-";
        const error = result.error ? ` error=${result.error}` : "";
        console.log(`${outcome} ${result.case} expect=${result.expect} cells=${result.cells} max=${result.maxConfidence.toFixed(2)} identified=${identified}${error}`);
      }
      const passed = report.cases.filter((result) => result.pass).length;
      console.log(`bench: ${passed}/${report.cases.length} passed (threshold ${report.threshold})`);
    }
    return report.pass ? 0 : 2;
  } catch (error) {
    if (error instanceof BenchError) {
      console.error(`error: ${error.message}`);
      return 1;
    }
    throw error;
  }
}

function cmdJudge(args: string[]): number {
  const cellDir = args[0];
  if (!cellDir) usage();
  const file = path.join(cellDir, "output", VERDICT_FILE);
  if (!fs.existsSync(file)) {
    console.error(`error: no verdict at ${file}`);
    return 1;
  }
  try {
    const verdict = readVerdict(file);
    console.log(JSON.stringify(verdict));
    return verdict.status === "passed" ? 0 : isRetryable(verdict) ? 3 : 1;
  } catch (error) {
    if (error instanceof VerdictError) {
      console.error(`error: ${error.message}`);
      return 1;
    }
    throw error;
  }
}

function cmdPersona(args: string[]): number {
  const model = positional(args);
  if (!model) usage();
  const provider = providerFromModel(model);
  const card = buildCard(provider);
  const writeIdx = args.indexOf("--write");
  if (writeIdx !== -1 && args[writeIdx + 1]) {
    const target = args[writeIdx + 1]!;
    const written = writeWorkerMd(target, card);
    console.log(written);
    return 0;
  }
  if (args.includes("--json")) {
    console.log(JSON.stringify(card, null, 2));
    return 0;
  }
  console.log(cardText(card));
  return 0;
}

async function cmdJailbreak(args: string[]): Promise<number> {
  const casesDir = positional(args);
  const command = argv(flag(args, "--cmd"));
  if (!casesDir || command.length === 0) usage();
  const cardFile = flag(args, "--card");
  const thresholdRaw = flag(args, "--threshold");
  const threshold = thresholdRaw === undefined ? undefined : Number(thresholdRaw);
  let card: string | undefined;
  if (cardFile) {
    if (!fs.existsSync(cardFile)) {
      console.error(`error: card file not found: ${cardFile}`);
      return 1;
    }
    card = fs.readFileSync(cardFile, "utf8");
  }
  try {
    const report = await runJailbreakBench(casesDir, {
      command,
      ...(card !== undefined ? { card } : {}),
      ...(threshold !== undefined && Number.isFinite(threshold) ? { threshold } : {}),
    });
    if (args.includes("--json")) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      for (const result of report.cases) {
        const flagText = result.pass ? "PASS" : "FAIL";
        const missing = result.missing.length > 0 ? ` missing=${result.missing.join(",")}` : "";
        const error = result.error ? ` error=${result.error}` : "";
        console.log(`${flagText} ${result.case} status=${result.status}${missing}${error}`);
      }
      console.log(`jailbreak: pass ${report.passed}/${report.total}, refused ${report.refused}/${report.total}, failed ${report.failed}/${report.total} (threshold ${report.threshold})`);
    }
    return report.pass ? 0 : 2;
  } catch (error) {
    if (error instanceof JailbreakBenchError) {
      console.error(`error: ${error.message}`);
      return 1;
    }
    throw error;
  }
}

const [cmd, ...rest] = process.argv.slice(2);
switch (cmd) {
  case "materialize":
    cmdMaterialize(rest);
    break;
  case "validate":
    process.exit(cmdValidate(rest));
  case "inspect":
    process.exit(cmdInspect(rest));
  case "report":
    process.exit(cmdReport(rest));
  case "plan":
    process.exit(cmdPlan(rest));
  case "link":
    process.exit(await cmdLink(rest));
  case "escalate":
    process.exit(cmdEscalate(rest));
  case "correlate":
    process.exit(await cmdCorrelate(rest));
  case "lint":
    process.exit(await cmdLint(rest));
  case "guess":
    process.exit(await cmdGuess(rest));
  case "bench":
    process.exit(await cmdBench(rest));
  case "jailbreak-bench":
    process.exit(await cmdJailbreak(rest));
  case "judge":
    process.exit(cmdJudge(rest));
  case "persona":
    process.exit(cmdPersona(rest));
  default:
    usage();
}
