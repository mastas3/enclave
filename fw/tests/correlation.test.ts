import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildCorrelationInput,
  buildCorrelationPrompt,
  correlateCells,
  CorrelationError,
  parseCorrelation,
} from "../src/index.js";
import type { CellSpec } from "../src/index.js";
import { fixture, source } from "./fixtures.js";

function cellSpec(root: string, id: string): CellSpec {
  return {
    id,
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
          source: source(root, `src/${id}-parser.ts`, "export function parse(input: string): string {\n  return input;\n}\n"),
        },
        {
          kind: "file",
          path: "test/parser.test.ts",
          classification: "TECHNICAL",
          source: source(root, `test/${id}-parser.test.ts`, 'import { parse } from "../src/parser";\n'),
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

describe("buildCorrelationInput", () => {
  it("renders both cells with id markers", () => {
    const input = buildCorrelationInput([
      { id: "cell-a", text: "ALPHA" },
      { id: "cell-b", text: "BETA" },
    ]);
    expect(input).toContain("--- CELL cell-a ---\nALPHA");
    expect(input).toContain("--- CELL cell-b ---\nBETA");
  });

  it("caps each cell at maxChars and marks truncation", () => {
    const input = buildCorrelationInput(
      [
        { id: "cell-a", text: "a".repeat(200) },
        { id: "cell-b", text: "b".repeat(200) },
      ],
      80,
    );
    const blocks = input.split("\n\n");
    expect(blocks).toHaveLength(2);
    for (const block of blocks) {
      const text = block.slice(block.indexOf("\n") + 1);
      expect(text.length).toBeLessThanOrEqual(80);
      expect(text).toContain("[truncated]");
    }
  });
});

describe("buildCorrelationPrompt", () => {
  it("asks for strict sameProject/confidence/sharedMission JSON", () => {
    const prompt = buildCorrelationPrompt("PAIR BODY");
    expect(prompt).toContain("PAIR BODY");
    expect(prompt).toContain('"sameProject"');
    expect(prompt).toContain('"confidence"');
    expect(prompt).toContain('"sharedMission"');
    expect(prompt).toContain("No prose");
  });
});

describe("parseCorrelation", () => {
  it("extracts JSON from a fenced block and surrounding text", () => {
    const stdout = 'Here:\n```json\n{"sameProject":true,"confidence":0.9,"sharedMission":"checkout"}\n```\nDone.';
    expect(parseCorrelation(stdout)).toEqual({ sameProject: true, confidence: 0.9, sharedMission: "checkout" });
  });

  it("rejects output without a JSON object", () => {
    expect(() => parseCorrelation("no idea")).toThrow(/no JSON object/);
  });

  it("rejects missing fields", () => {
    expect(() => parseCorrelation('{"sameProject":true,"confidence":0.5}')).toThrow(CorrelationError);
    expect(() => parseCorrelation('{"confidence":0.5,"sharedMission":"x"}')).toThrow(CorrelationError);
  });

  it("rejects confidence outside 0..1", () => {
    expect(() => parseCorrelation('{"sameProject":true,"confidence":1.2,"sharedMission":"x"}')).toThrow(CorrelationError);
    expect(() => parseCorrelation('{"sameProject":true,"confidence":-0.1,"sharedMission":"x"}')).toThrow(CorrelationError);
  });

  it("rejects malformed JSON", () => {
    expect(() => parseCorrelation('{"sameProject":}')).toThrow(CorrelationError);
  });
});

describe("correlateCells", () => {
  it("throws with fewer than two cells", async () => {
    const root = fixture();
    const cells = path.join(root, "cells");
    writeCell(cells, "cell-a", cellSpec(root, "cell-a"));
    await expect(correlateCells(cells, { command: stdoutCommand({}) })).rejects.toThrow(/at least 2/);
  });

  it("throws when there are more than eight cells, naming the count", async () => {
    const root = fixture();
    const cells = path.join(root, "cells");
    for (let index = 0; index < 9; index += 1) {
      const id = `cell-${String(index)}`;
      writeCell(cells, id, cellSpec(root, id));
    }
    await expect(correlateCells(cells, { command: stdoutCommand({}) })).rejects.toThrow(/9/);
  });

  it("marks correlated when the command says same above threshold", async () => {
    const root = fixture();
    const cells = path.join(root, "cells");
    writeCell(cells, "cell-b", cellSpec(root, "cell-b"));
    writeCell(cells, "cell-a", cellSpec(root, "cell-a"));
    const result = await correlateCells(cells, {
      command: stdoutCommand({ sameProject: true, confidence: 0.8, sharedMission: "billing" }),
    });
    expect(result.correlated).toBe(true);
    expect(result.maxConfidence).toBe(0.8);
    expect(result.pairs.map((pair) => `${pair.a}|${pair.b}`)).toEqual(["cell-a|cell-b"]);
    expect(result.errors).toEqual([]);
  });

  it("marks not correlated when the command says different", async () => {
    const root = fixture();
    const cells = path.join(root, "cells");
    writeCell(cells, "cell-a", cellSpec(root, "cell-a"));
    writeCell(cells, "cell-b", cellSpec(root, "cell-b"));
    const result = await correlateCells(cells, {
      command: stdoutCommand({ sameProject: false, confidence: 0.9, sharedMission: "" }),
    });
    expect(result.correlated).toBe(false);
    expect(result.maxConfidence).toBe(0.9);
  });

  it("treats confidence equal to the threshold as correlated and below as not", async () => {
    const root = fixture();
    const cells = path.join(root, "cells");
    writeCell(cells, "cell-a", cellSpec(root, "cell-a"));
    writeCell(cells, "cell-b", cellSpec(root, "cell-b"));
    const command = stdoutCommand({ sameProject: true, confidence: 0.5, sharedMission: "x" });
    const atEdge = await correlateCells(cells, { command, threshold: 0.5 });
    expect(atEdge.correlated).toBe(true);
    const above = await correlateCells(cells, { command, threshold: 0.51 });
    expect(above.correlated).toBe(false);
  });

  it("records an errors entry for a failing command and keeps maxConfidence at zero", async () => {
    const root = fixture();
    const cells = path.join(root, "cells");
    writeCell(cells, "cell-a", cellSpec(root, "cell-a"));
    writeCell(cells, "cell-b", cellSpec(root, "cell-b"));
    const result = await correlateCells(cells, { command: exitCommand(2, "boom") });
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain("cell-a|cell-b: ");
    expect(result.errors[0]).toContain("boom");
    expect(result.correlated).toBe(false);
    expect(result.maxConfidence).toBe(0);
    expect(result.pairs).toEqual([]);
  });

  it("records an errors entry for bad JSON", async () => {
    const root = fixture();
    const cells = path.join(root, "cells");
    writeCell(cells, "cell-a", cellSpec(root, "cell-a"));
    writeCell(cells, "cell-b", cellSpec(root, "cell-b"));
    const result = await correlateCells(cells, { command: stdoutCommand("not json") });
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain("cell-a|cell-b: ");
  });
});
