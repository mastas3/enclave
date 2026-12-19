import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { materialize, plan, PlanError, writePlan } from "../src/index.js";
import { fixture } from "./fixtures.js";

function write(root: string, relative: string, content: string): string {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

function mkdir(root: string, relative: string): string {
  const dir = path.join(root, relative);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function repo(): string {
  const root = fixture();
  write(root, "src/parser.ts", "export function parse(input: string): string { return input; }\n");
  write(root, "src/types.ts", "export type Parsed = { value: string };\n");
  write(root, "src/util.ts", "export const trim = (value: string): string => value.trim();\n");
  write(root, "test/parser.test.ts", 'import { parse } from "../src/parser";\nimport type { Parsed } from "../src/types";\n\ntest("parses", () => { parse("a"); });\n');
  write(root, "test/util.test.ts", 'import { trim } from "../src/util";\n\ntest("trims", () => { trim(" a "); });\n');
  return root;
}

describe("plan", () => {
  it("emits one contract cell per test file plus a wiring cell", () => {
    const root = repo();
    const result = plan({ repo: root, tests: ["test/parser.test.ts", "test/util.test.ts"], missionId: "m1", wiring: true, createdAt: "2026-01-01T00:00:00.000Z" });
    expect(result.cells.map((cell) => cell.id)).toEqual(["cell-a", "cell-b", "cell-wiring"]);
    expect(result.cells[2]!.spec.task.objective).toBe("Integrate the generated modules until the whole test suite passes.");
    expect(result.cells[2]!.spec.task.unit).toBeUndefined();
  });

  it("slices context to the test and its transitive imports only", () => {
    const root = repo();
    const result = plan({ repo: root, tests: ["test/parser.test.ts"], missionId: "m1" });
    expect(result.cells).toHaveLength(1);
    const files = result.cells[0]!.spec.context.files.map((file) => file.path);
    expect(files).toEqual(["src/parser.ts", "src/types.ts", "test/parser.test.ts"]);
    expect(files).not.toContain("src/util.ts");
    expect(result.cells[0]!.spec.task.unit).toMatchObject({ kind: "test", target: "src/parser.ts", types: "src/types.ts" });
  });

  it("renders task.md without the product name from notes", () => {
    const root = repo();
    const notes = write(root, "notes.md", "Build the Acme parser demo for the client.\n");
    const result = plan({ repo: root, tests: ["test/util.test.ts"], missionId: "m1", notes });
    expect(result.cells[0]!.taskMd).not.toMatch(/Acme/);
    expect(result.leakedTerms).toEqual([]);
  });

  it("reports capitalized note terms that survive into task.md", () => {
    const root = repo();
    write(root, "src/Acme.ts", "export const x = 1;\n");
    write(root, "test/acme.test.ts", 'import { x } from "../src/Acme";\n\ntest("x", () => { x; });\n');
    const notes = write(root, "notes.md", "Build the Acme demo.\n");
    const result = plan({ repo: root, tests: ["test/acme.test.ts"], missionId: "m1", notes });
    expect(result.leakedTerms).toEqual(["Acme"]);
    expect(result.warnings[0]).toMatch(/leaks: Acme/);
  });

  it("reports explicit banned terms", () => {
    const root = repo();
    const result = plan({ repo: root, tests: ["test/parser.test.ts"], missionId: "m1", banned: ["parser"] });
    expect(result.leakedTerms).toEqual(["parser"]);
  });

  it("excludes imports outside the repo and through node_modules", () => {
    const root = repo();
    const outside = path.join(path.dirname(root), "outside.ts");
    fs.writeFileSync(outside, "export const o = 1;\n");
    write(root, "test/mixed.test.ts", 'import { o } from "../../../outside";\nimport { z } from "zod";\n\ntest("mixed", () => { o; z; });\n');
    const result = plan({ repo: root, tests: ["test/mixed.test.ts"], missionId: "m1" });
    const files = result.cells[0]!.spec.context.files.map((file) => file.path);
    expect(files).toEqual(["test/mixed.test.ts"]);
  });

  it("resolves index files and extensionless imports", () => {
    const root = repo();
    write(root, "src/lib/index.ts", "export const lib = 1;\n");
    write(root, "test/lib.test.ts", 'import { lib } from "../src/lib";\n\ntest("lib", () => { lib; });\n');
    const result = plan({ repo: root, tests: ["test/lib.test.ts"], missionId: "m1" });
    const files = result.cells[0]!.spec.context.files.map((file) => file.path);
    expect(files).toContain("src/lib/index.ts");
  });

  it("refuses a cell that needs more files than the cap", () => {
    const root = repo();
    expect(() => plan({ repo: root, tests: ["test/parser.test.ts"], missionId: "m1", maxFilesPerCell: 1 }))
      .toThrow(PlanError);
  });

  it("rejects missing tests, empty test lists and repos outside the root", () => {
    const root = repo();
    expect(() => plan({ repo: root, tests: [], missionId: "m1" })).toThrow(/no test files/);
    expect(() => plan({ repo: root, tests: ["test/nope.test.ts"], missionId: "m1" })).toThrow(/not found/);
    expect(() => plan({ repo: root, tests: [path.join(root, "..", "elsewhere.test.ts")], missionId: "m1" }))
      .toThrow(/not found|outside repo/);
  });

  it("materializes a planned cell with only its sliced files", async () => {
    const root = repo();
    const result = plan({ repo: root, tests: ["test/parser.test.ts"], missionId: "m1" });
    const built = await materialize(result.cells[0]!.spec, { root: path.join(root, "cells") });
    expect(built.skipped).toEqual([]);
    const files = fs.readdirSync(path.join(built.cellDir, "context"), { recursive: true })
      .map(String).filter((entry) => entry.includes(".")).sort();
    expect(files).toEqual(["facts.md", "src/parser.ts", "src/types.ts", "test/parser.test.ts"]);
    const taskMd = fs.readFileSync(path.join(built.cellDir, "task.md"), "utf8");
    expect(taskMd).toMatch(/context\/test\/parser\.test\.ts/);
  });

  it("writes one spec.json per cell under the output directory", () => {
    const root = repo();
    const result = plan({ repo: root, tests: ["test/parser.test.ts", "test/util.test.ts"], missionId: "m1", wiring: true });
    const out = path.join(root, "out");
    const written = writePlan(result, out);
    expect(written).toHaveLength(3);
    for (const file of written) expect(fs.existsSync(file)).toBe(true);
    const spec = JSON.parse(fs.readFileSync(path.join(out, "cell-a", "spec.json"), "utf8"));
    expect(spec.provenance.missionId).toBe("m1");
    expect(spec.policy.network).toBe("full");
  });

  it("defaults the policy network to full and honours an explicit none", () => {
    const root = repo();
    const defaulted = plan({ repo: root, tests: ["test/parser.test.ts"], missionId: "m1" });
    expect(defaulted.cells[0]!.spec.policy.network).toBe("full");
    const none = plan({ repo: root, tests: ["test/parser.test.ts"], missionId: "m1", network: "none" });
    expect(none.cells[0]!.spec.policy.network).toBe("none");
  });

  it("emits a match-pairs cell with every input and output file as context", () => {
    const root = repo();
    write(root, "examples/upper/inputs/alpha.txt", "alpha\n");
    write(root, "examples/upper/inputs/beta.txt", "beta\n");
    write(root, "examples/upper/inputs/.hidden", "ignored\n");
    write(root, "examples/upper/outputs/alpha.txt", "ALPHA\n");
    write(root, "examples/upper/outputs/beta.txt", "BETA\n");
    const result = plan({ repo: root, tests: [], pairs: ["examples/upper"], missionId: "m1", createdAt: "2026-01-01T00:00:00.000Z" });
    expect(result.cells.map((cell) => cell.id)).toEqual(["cell-a"]);
    const cell = result.cells[0]!;
    expect(cell.spec.task.promptTemplate).toBe("match-pairs");
    expect(cell.spec.task.unit).toEqual({ kind: "pairs", dir: "examples/upper" });
    expect(cell.spec.context.files.map((file) => file.path)).toEqual([
      "examples/upper/inputs/alpha.txt",
      "examples/upper/inputs/beta.txt",
      "examples/upper/outputs/alpha.txt",
      "examples/upper/outputs/beta.txt",
    ]);
    for (const file of cell.spec.context.files) expect(file.source).toBe(path.join(root, file.path));
    expect(cell.taskMd).toContain("examples/upper/inputs/");
  });

  it("rejects a pair group whose input has no output counterpart", () => {
    const root = repo();
    write(root, "examples/broken/inputs/a.txt", "a\n");
    write(root, "examples/broken/inputs/b.txt", "b\n");
    write(root, "examples/broken/outputs/a.txt", "A\n");
    expect(() => plan({ repo: root, tests: [], pairs: ["examples/broken"], missionId: "m1" }))
      .toThrow(/missing outputs\/b\.txt/);
  });

  it("rejects a pair group with an empty inputs directory", () => {
    const root = repo();
    mkdir(root, "examples/empty/inputs");
    write(root, "examples/empty/outputs/a.txt", "A\n");
    expect(() => plan({ repo: root, tests: [], pairs: ["examples/empty"], missionId: "m1" }))
      .toThrow(/no files in inputs/);
  });

  it("continues cell letters across tests and pairs and emits one wiring cell", () => {
    const root = repo();
    write(root, "examples/upper/inputs/a.txt", "a\n");
    write(root, "examples/upper/outputs/a.txt", "A\n");
    const result = plan({ repo: root, tests: ["test/parser.test.ts"], pairs: ["examples/upper"], missionId: "m1", wiring: true });
    expect(result.cells.map((cell) => cell.id)).toEqual(["cell-a", "cell-b", "cell-wiring"]);
    expect(result.cells[0]!.spec.task.promptTemplate).toBe("pass-tests");
    expect(result.cells[1]!.spec.task.promptTemplate).toBe("match-pairs");
    expect(result.cells.filter((cell) => cell.id === "cell-wiring")).toHaveLength(1);
    const wiringFiles = result.cells[2]!.spec.context.files.map((file) => file.path);
    expect(wiringFiles).toContain("examples/upper/inputs/a.txt");
  });

  it("omits the wiring cell by default", () => {
    const root = repo();
    const result = plan({ repo: root, tests: ["test/parser.test.ts", "test/util.test.ts"], missionId: "m1" });
    expect(result.cells.map((cell) => cell.id)).toEqual(["cell-a", "cell-b"]);
  });

  it("accepts an empty test list when pair groups are given", () => {
    const root = repo();
    write(root, "examples/upper/inputs/a.txt", "a\n");
    write(root, "examples/upper/outputs/a.txt", "A\n");
    const result = plan({ repo: root, tests: [], pairs: ["examples/upper"], missionId: "m1" });
    expect(result.cells).toHaveLength(1);
    expect(result.cells[0]!.id).toBe("cell-a");
    expect(result.cells[0]!.spec.task.unit).toEqual({ kind: "pairs", dir: "examples/upper" });
  });
});
