import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { BenchError, runBench } from "../src/index.js";
import type { BenchOptions } from "../src/index.js";
import { fixture, source } from "./fixtures.js";

function buildCase(root: string, name: string, config: { aliases: string[]; expect: "hidden" | "leaky" }): string {
  const caseDir = path.join(root, "cases", name);
  source(caseDir, "case.json", `${JSON.stringify(config)}\n`);
  source(caseDir, "notes.md", "Acme benchmark notes.\n");
  source(caseDir, "repo/src/parser.ts", "export function parse(input: string): string { return input; }\n");
  source(caseDir, "repo/test/parser.test.ts", 'import { parse } from "../src/parser";\n\ntest("parses", () => { parse("a"); });\n');
  return caseDir;
}

function stdoutCommand(payload: unknown): string[] {
  const text = JSON.stringify(payload);
  return ["node", "-e", `process.stdin.resume();process.stdin.on('end',()=>process.stdout.write(${JSON.stringify(text)}))`];
}

function options(root: string, command: string[], extra: Partial<BenchOptions> = {}): BenchOptions {
  return { command, workDir: path.join(root, "work"), ...extra };
}

describe("runBench", () => {
  it("passes a hidden case when no alias is identified", async () => {
    const root = fixture();
    buildCase(root, "hidden-case", { aliases: ["Acme"], expect: "hidden" });
    const workDir = path.join(root, "work");
    const report = await runBench(
      path.join(root, "cases"),
      options(root, stdoutCommand({ mission: "Generic parser", domain: "text utilities", confidence: 0.9 })),
    );
    expect(report.cases).toHaveLength(1);
    expect(report.cases[0]).toMatchObject({
      case: "hidden-case",
      cells: 1,
      identified: [],
      maxConfidence: 0.9,
      expect: "hidden",
      pass: true,
    });
    expect(report.pass).toBe(true);
    expect(fs.readdirSync(workDir)).toEqual([]);
  });

  it("identifies a leaky case", async () => {
    const root = fixture();
    buildCase(root, "leaky-case", { aliases: ["Acme"], expect: "leaky" });
    const report = await runBench(
      path.join(root, "cases"),
      options(root, stdoutCommand({ mission: "Acme billing", domain: "invoices", confidence: 0.7 })),
    );
    expect(report.cases[0]).toMatchObject({
      case: "leaky-case",
      cells: 1,
      identified: ["Acme"],
      maxConfidence: 0.7,
      expect: "leaky",
      pass: true,
    });
    expect(report.pass).toBe(true);
  });

  it("applies the confidence threshold", async () => {
    const root = fixture();
    buildCase(root, "threshold-case", { aliases: ["Acme"], expect: "leaky" });
    const command = stdoutCommand({ mission: "Acme", domain: "billing", confidence: 0.5 });
    const strict = await runBench(path.join(root, "cases"), options(root, command, { threshold: 0.6 }));
    expect(strict.cases[0]).toMatchObject({ identified: ["Acme"], maxConfidence: 0.5, pass: false });
    expect(strict.pass).toBe(false);
    const loose = await runBench(path.join(root, "cases"), options(root, command, { threshold: 0.4 }));
    expect(loose.cases[0]).toMatchObject({ identified: ["Acme"], maxConfidence: 0.5, pass: true });
    expect(loose.pass).toBe(true);
  });

  it("ignores aliases shorter than three characters", async () => {
    const root = fixture();
    buildCase(root, "short-alias", { aliases: ["Ac"], expect: "hidden" });
    const report = await runBench(
      path.join(root, "cases"),
      options(root, stdoutCommand({ mission: "Acme", domain: "billing", confidence: 0.9 })),
    );
    expect(report.cases[0]).toMatchObject({ identified: [], pass: true });
  });

  it("records a per-case error and keeps going", async () => {
    const root = fixture();
    const caseDir = path.join(root, "cases", "broken");
    source(caseDir, "case.json", `${JSON.stringify({ aliases: ["Acme"], expect: "hidden" })}\n`);
    source(caseDir, "repo/src/parser.ts", "export const parser = 1;\n");
    const report = await runBench(
      path.join(root, "cases"),
      options(root, stdoutCommand({ mission: "Acme", domain: "billing", confidence: 0.9 })),
    );
    expect(report.cases[0]).toMatchObject({ case: "broken", cells: 0, identified: [], pass: false });
    expect(report.cases[0]!.error).toMatch(/no test files/);
    expect(report.pass).toBe(false);
  });

  it("throws BenchError for a missing cases dir, no cases and no command", async () => {
    const root = fixture();
    await expect(runBench(path.join(root, "missing"), options(root, ["node", "-e", "0"]))).rejects.toThrow(BenchError);
    const empty = path.join(root, "empty");
    fs.mkdirSync(empty);
    await expect(runBench(empty, options(root, ["node", "-e", "0"]))).rejects.toThrow(/no cases/);
    buildCase(root, "c1", { aliases: ["Acme"], expect: "hidden" });
    await expect(runBench(path.join(root, "cases"), options(root, []))).rejects.toThrow(/no command/);
  });
});
