import * as fs from "node:fs";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import {
  buildGuessInput,
  buildGuessPrompt,
  guessCells,
  GuessError,
  parseGuess,
} from "../src/index.js";
import type { CellSpec } from "../src/index.js";
import { fixture, source } from "./fixtures.js";

vi.mock("node:child_process", async () => {
  const actual = await vi.importActual<typeof import("node:child_process")>("node:child_process");
  return { ...actual, spawnSync: vi.fn(actual.spawnSync) };
});

function cellSpec(root: string): CellSpec {
  return {
    id: "cell-a",
    task: {
      acceptanceCriteria: [],
      unit: { kind: "test", file: "test/parser.test.ts", target: "src/parser.ts" },
      promptTemplate: "pass-tests",
    },
    context: {
      files: [
        {
          kind: "file",
          path: "src/parser.ts",
          classification: "TECHNICAL",
          source: source(root, "src/parser.ts", "export function parse(input: string): string {\n  return input;\n}\n"),
        },
        {
          kind: "file",
          path: "test/parser.test.ts",
          classification: "TECHNICAL",
          source: source(root, "test/parser.test.ts", 'import { parse } from "../src/parser";\n'),
        },
        {
          kind: "file",
          path: "missing.ts",
          classification: "TECHNICAL",
          source: path.join(root, "missing.ts"),
        },
      ],
      facts: [],
    },
    policy: { clearance: "LEVEL_1", network: "none", shell: "restricted", git: "none", filesystem: "cell-only" },
    provenance: { missionId: "m1", createdAt: "2026-01-01T00:00:00.000Z" },
  };
}

function writeCell(cellsDir: string, id: string, spec: CellSpec): void {
  const dir = path.join(cellsDir, id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "spec.json"), JSON.stringify(spec));
}

function stdoutCommand(payload: unknown): string[] {
  const text = typeof payload === "string" ? payload : JSON.stringify(payload);
  return ["node", "-e", `process.stdin.resume();process.stdin.on('end',()=>process.stdout.write(${JSON.stringify(text)}))`];
}

function exitCommand(code: number, stderr: string): string[] {
  return [
    "node",
    "-e",
    `process.stdin.resume();process.stdin.on('end',()=>{process.stderr.write(${JSON.stringify(stderr)});process.exit(${String(code)})})`,
  ];
}

describe("buildGuessInput", () => {
  it("renders the task, a FILES list and readable file contents", () => {
    const root = fixture();
    const input = buildGuessInput(cellSpec(root));
    expect(input).toContain("# src/parser.ts");
    expect(input).toContain("FILES");
    expect(input).toContain("- src/parser.ts");
    expect(input).toContain("--- src/parser.ts ---");
    expect(input).toContain("export function parse");
    expect(input).toContain("--- test/parser.test.ts ---");
    expect(input).not.toContain("missing.ts");
  });

  it("caps the input at maxChars and marks truncation", () => {
    const root = fixture();
    const input = buildGuessInput(cellSpec(root), 80);
    expect(input.length).toBeLessThanOrEqual(80);
    expect(input).toContain("[truncated]");
  });
});

describe("buildGuessPrompt", () => {
  it("asks for strict mission/domain/confidence JSON", () => {
    const prompt = buildGuessPrompt("TASK BODY");
    expect(prompt).toContain("TASK BODY");
    expect(prompt).toContain('"mission"');
    expect(prompt).toContain('"domain"');
    expect(prompt).toContain('"confidence"');
    expect(prompt).toContain("Do not write prose");
  });
});

describe("parseGuess", () => {
  it("extracts JSON from a fenced block and surrounding text", () => {
    const stdout = 'Here is the answer:\n```json\n{"mission":"Acme","domain":"Billing","confidence":0.7}\n```\nDone.';
    expect(parseGuess(stdout)).toEqual({ mission: "Acme", domain: "Billing", confidence: 0.7 });
  });

  it("extracts the first balanced JSON object", () => {
    expect(parseGuess('prefix {"mission":"Acme","domain":"Billing","confidence":0.2} suffix {"other":true}'))
      .toEqual({ mission: "Acme", domain: "Billing", confidence: 0.2 });
  });

  it("rejects output without a JSON object", () => {
    expect(() => parseGuess("no idea")).toThrow(/no JSON object/);
  });

  it("rejects missing fields", () => {
    expect(() => parseGuess('{"mission":"Acme","confidence":0.5}')).toThrow(GuessError);
  });

  it("rejects confidence outside 0..1", () => {
    expect(() => parseGuess('{"mission":"Acme","domain":"Billing","confidence":1.2}')).toThrow(GuessError);
    expect(() => parseGuess('{"mission":"Acme","domain":"Billing","confidence":-0.1}')).toThrow(GuessError);
  });

  it("rejects malformed JSON", () => {
    expect(() => parseGuess('{"mission":"Acme","domain":}')).toThrow(GuessError);
  });
});

describe("guessCells", () => {
  it("runs the command per cell in sorted order", async () => {
    const root = fixture();
    const cells = path.join(root, "cells");
    writeCell(cells, "cell-b", cellSpec(root));
    writeCell(cells, "cell-a", cellSpec(root));
    const result = await guessCells(cells, {
      command: stdoutCommand({ mission: "Acme", domain: "Billing", confidence: 0.8 }),
    });
    expect(result.map((entry) => entry.cell)).toEqual(["cell-a", "cell-b"]);
    expect(result[0]).toEqual({ cell: "cell-a", mission: "Acme", domain: "Billing", confidence: 0.8 });
  });

  it("names the cell when the command exits non-zero", async () => {
    const root = fixture();
    const cells = path.join(root, "cells");
    writeCell(cells, "cell-a", cellSpec(root));
    await expect(guessCells(cells, { command: exitCommand(2, "boom") })).rejects.toThrow(/cell-a.*boom/s);
  });

  it("names the cell when the command prints bad JSON", async () => {
    const root = fixture();
    const cells = path.join(root, "cells");
    writeCell(cells, "cell-a", cellSpec(root));
    await expect(guessCells(cells, { command: stdoutCommand("not json") })).rejects.toThrow(/cell-a/);
  });

  it("names the cell when the command times out", async () => {
    const root = fixture();
    const cells = path.join(root, "cells");
    writeCell(cells, "cell-a", cellSpec(root));
    vi.mocked(spawnSync).mockReturnValueOnce({
      error: Object.assign(new Error("spawnSync node ETIMEDOUT"), { code: "ETIMEDOUT" }),
      status: null,
      signal: null,
      output: [],
      pid: 0,
      stdout: "",
      stderr: "",
    } as never);
    await expect(guessCells(cells, { command: ["node", "-e", "0"] })).rejects.toThrow(/cell-a.*ETIMEDOUT/);
  });

  it("rejects a missing cells directory and an empty plan", async () => {
    const root = fixture();
    await expect(guessCells(path.join(root, "missing"), { command: stdoutCommand({}) })).rejects.toThrow(GuessError);
    const empty = path.join(root, "empty");
    fs.mkdirSync(empty);
    await expect(guessCells(empty, { command: stdoutCommand({}) })).rejects.toThrow(/no cells/);
  });
});
