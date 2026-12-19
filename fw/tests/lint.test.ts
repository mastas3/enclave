import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { lintMission, LintError, plan, writePlan } from "../src/index.js";
import type { CellSpec } from "../src/index.js";
import { fixture } from "./fixtures.js";

function cellSpec(objective: string): CellSpec {
  return {
    id: "cell-a",
    task: { objective, acceptanceCriteria: [] },
    context: { files: [], facts: [] },
    policy: { clearance: "LEVEL_1", network: "none", shell: "restricted", git: "none", filesystem: "cell-only" },
    provenance: { missionId: "m1", createdAt: "2026-01-01T00:00:00.000Z" },
  };
}

function writeCell(cellsDir: string, id: string, content: string): void {
  const dir = path.join(cellsDir, id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "spec.json"), content);
}

function write(root: string, relative: string, content: string): string {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

describe("lintMission", () => {
  it("reports a banned term", async () => {
    const root = fixture();
    const cells = path.join(root, "cells");
    writeCell(cells, "cell-a", JSON.stringify(cellSpec("Implement the widget parser.")));
    const result = await lintMission(cells, { banned: ["widget"] });
    expect(result.ok).toBe(false);
    expect(result.findings).toEqual([{ cell: "cell-a", kind: "banned", term: "widget" }]);
    expect(result.errors).toEqual([]);
  });

  it("reports a capitalized note term", async () => {
    const root = fixture();
    const cells = path.join(root, "cells");
    write(root, "notes.md", "Acme.\n");
    writeCell(cells, "cell-a", JSON.stringify(cellSpec("Implement the Acme parser.")));
    const result = await lintMission(cells, { notes: path.join(root, "notes.md") });
    expect(result.findings).toEqual([{ cell: "cell-a", kind: "banned", term: "Acme" }]);
  });

  it("reports overlap above the threshold and ignores the stoplist", async () => {
    const root = fixture();
    const cells = path.join(root, "cells");
    write(root, "notes.md", "checkpoint gate arrives at output time.\n");
    writeCell(cells, "cell-a", JSON.stringify(cellSpec("Move the checkpoint gate before output.")));
    const notes = path.join(root, "notes.md");
    const strict = await lintMission(cells, { notes });
    expect(strict.findings).toEqual([{ cell: "cell-a", kind: "overlap", term: "checkpoint" }]);
    const loose = await lintMission(cells, { notes, minLength: 4 });
    expect(loose.findings).toEqual([
      { cell: "cell-a", kind: "overlap", term: "checkpoint" },
      { cell: "cell-a", kind: "overlap", term: "gate" },
    ]);
    expect(loose.findings.some((finding) => finding.term === "output")).toBe(false);
  });

  it("tolerates findings up to the allow count", async () => {
    const root = fixture();
    const cells = path.join(root, "cells");
    writeCell(cells, "cell-a", JSON.stringify(cellSpec("Implement the widget parser.")));
    const result = await lintMission(cells, { banned: ["widget"], allow: 1 });
    expect(result.findings).toHaveLength(1);
    expect(result.ok).toBe(true);
  });

  it("passes a clean plan", async () => {
    const root = fixture();
    write(root, "src/parser.ts", "export function parse(input: string): string { return input; }\n");
    write(root, "test/parser.test.ts", 'import { parse } from "../src/parser";\n\ntest("parses", () => { parse("a"); });\n');
    const planned = plan({ repo: root, tests: ["test/parser.test.ts"], missionId: "m1" });
    const cells = path.join(root, "cells");
    writePlan(planned, cells);
    const result = await lintMission(cells);
    expect(result).toEqual({ ok: true, findings: [], guessed: [], errors: [] });
  });

  it("throws when the cells dir is unknown or empty", async () => {
    const root = fixture();
    await expect(lintMission(path.join(root, "missing"))).rejects.toThrow(LintError);
    const empty = path.join(root, "empty");
    fs.mkdirSync(empty);
    await expect(lintMission(empty)).rejects.toThrow(/no cells/);
  });

  it("records broken JSON as an error and skips the cell", async () => {
    const root = fixture();
    const cells = path.join(root, "cells");
    writeCell(cells, "cell-a", "{");
    const result = await lintMission(cells);
    expect(result.ok).toBe(false);
    expect(result.findings).toEqual([]);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatch(/cell-a: invalid spec/);
  });

  it("adds a finding when the guess command is confident", async () => {
    const root = fixture();
    const cells = path.join(root, "cells");
    writeCell(cells, "cell-a", JSON.stringify(cellSpec("Implement the parser.")));
    const script = "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>console.log(JSON.stringify({confidence:0.9})))";
    const result = await lintMission(cells, { guessCommand: ["node", "-e", script] });
    expect(result.guessed).toEqual([{ cell: "cell-a", confidence: 0.9 }]);
    expect(result.findings).toContainEqual({ cell: "cell-a", kind: "banned", term: "guess:0.9" });
    expect(result.errors).toEqual([]);
  });

  it("records unparseable guess output as an error", async () => {
    const root = fixture();
    const cells = path.join(root, "cells");
    writeCell(cells, "cell-a", JSON.stringify(cellSpec("Implement the parser.")));
    const result = await lintMission(cells, { guessCommand: ["node", "-e", "console.log('nope')"] });
    expect(result.guessed).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatch(/invalid JSON/);
  });
});
