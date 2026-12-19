import { describe, expect, it } from "vitest";
import { compileCell, CompilationError } from "../src/compiler.js";
import type { CompileInput } from "../src/compiler.js";

function happyInput(overrides?: Partial<CompileInput>): CompileInput {
  return {
    taskId: "task-42",
    objective: "Implement feature X",
    acceptanceCriteria: [
      { id: "AC-1", text: "Feature X works" },
      { id: "AC-2", text: "Feature X is tested" },
    ],
    candidates: [
      { path: "src/feature.ts", classification: "TECHNICAL", reason: "implementation", required: true },
      { path: "package.json", classification: "PUBLIC", reason: "dependencies", required: true },
      { path: "README.md", classification: "PUBLIC", reason: "documentation", required: false },
      { path: "docs/notes.md", classification: "PUBLIC", reason: "notes", required: false },
    ],
    facts: [
      { value: "API endpoint is /v1/feature", classification: "TECHNICAL", required: true },
      { value: "team uses vitest", classification: "PUBLIC", required: false },
    ],
    interfaces: [
      { name: "FeatureAPI", content: "interface FeatureAPI { ... }", classification: "TECHNICAL" },
    ],
    budget: {
      maxFiles: 5,
      maxBytes: 100_000,
      maxFacts: 5,
      allowedClassifications: ["PUBLIC", "TECHNICAL"],
      maximumClearance: "LEVEL_3",
    },
    clearance: "LEVEL_2",
    missionId: "mission-alpha",
    ...overrides,
  };
}

describe("compileCell", () => {
  it("happy path: includes required files, excludes README/docs, builds spec correctly", () => {
    const result = compileCell(happyInput());
    const spec = result.spec;

    expect(spec.id).toBe("task-42");
    expect(spec.task.objective).toBe("Implement feature X");
    expect(spec.task.acceptanceCriteria).toEqual(["AC-1: Feature X works", "AC-2: Feature X is tested"]);

    const filePaths = spec.context.files.map(f => f.path);
    expect(filePaths).toContain("src/feature.ts");
    expect(filePaths).toContain("package.json");
    expect(filePaths).not.toContain("README.md");
    expect(filePaths).not.toContain("docs/notes.md");

    expect(spec.context.facts.length).toBe(2);
    expect(spec.context.interfaces).toBeDefined();
    expect(spec.context.interfaces!.length).toBe(1);

    expect(spec.policy).toEqual({
      clearance: "LEVEL_2",
      network: "none",
      shell: "restricted",
      git: "none",
      filesystem: "cell-only",
    });
    expect(spec.provenance.missionId).toBe("mission-alpha");
    expect(spec.provenance.createdAt).toBeTruthy();

    const fileDecisions = result.explanation.filter(d => d.item === "src/feature.ts" || d.item === "package.json");
    for (const d of fileDecisions) expect(d.included).toBe(true);

    const readmeDecision = result.explanation.find(d => d.item === "README.md");
    expect(readmeDecision).toBeDefined();
    expect(readmeDecision!.included).toBe(false);
    expect(readmeDecision!.reason).toBe("non-essential");

    const missionDecision = result.explanation.find(d => d.item === "mission description");
    expect(missionDecision).toBeDefined();
    expect(missionDecision!.included).toBe(false);
    expect(missionDecision!.reason).toBe("mission knowledge stays with the orchestrator");
  });

  it("classification gate: excludes non-required BUSINESS_SENSITIVE candidate", () => {
    const input = happyInput({
      candidates: [
        { path: "secrets.txt", classification: "BUSINESS_SENSITIVE", reason: "sensitive config", required: false },
        { path: "src/main.ts", classification: "TECHNICAL", reason: "code", required: true },
      ],
    });
    const result = compileCell(input);
    const decision = result.explanation.find(d => d.item === "secrets.txt");
    expect(decision).toBeDefined();
    expect(decision!.included).toBe(false);
    expect(decision!.reason).toBe("classification BUSINESS_SENSITIVE not allowed by budget");
    expect(result.spec.context.files.find(f => f.path === "secrets.txt")).toBeUndefined();
  });

  it("classification gate: required BUSINESS_SENSITIVE → CompilationError with CELL_COMPILATION_FAILED", () => {
    const input = happyInput({
      candidates: [
        { path: "secrets.txt", classification: "BUSINESS_SENSITIVE", reason: "sensitive config", required: true },
      ],
    });
    expect(() => compileCell(input)).toThrow(CompilationError);
    try {
      compileCell(input);
    } catch (e) {
      const err = e as CompilationError;
      expect(err.message).toMatch(/^CELL_COMPILATION_FAILED/);
      expect(err.details.suggestedOptions).toEqual([
        "abstract required interfaces",
        "create intermediary task",
        "raise clearance explicitly",
      ]);
      expect(err.details.missing).toContain("secrets.txt");
      expect(err.details.violations.length).toBeGreaterThan(0);
    }
  });

  it("budget: too many required files → CompilationError", () => {
    const input = happyInput({
      candidates: [
        { path: "a.ts", classification: "TECHNICAL", reason: "a", required: true },
        { path: "b.ts", classification: "TECHNICAL", reason: "b", required: true },
        { path: "c.ts", classification: "TECHNICAL", reason: "c", required: true },
      ],
      budget: { ...happyInput().budget, maxFiles: 2 },
    });
    expect(() => compileCell(input)).toThrow(CompilationError);
    try {
      compileCell(input);
    } catch (e) {
      const err = e as CompilationError;
      expect(err.message).toMatch(/CELL_COMPILATION_FAILED/);
      expect(err.details.violations.some(v => v.why.includes("maxFiles"))).toBe(true);
    }
  });

  it("budget: bytes over → CompilationError", () => {
    const input = happyInput({
      candidates: [
        { path: "large.ts", classification: "TECHNICAL", reason: "big file", required: true, originBytes: 5000 },
      ],
      budget: { ...happyInput().budget, maxBytes: 1000 },
    });
    expect(() => compileCell(input)).toThrow(CompilationError);
    try {
      compileCell(input);
    } catch (e) {
      const err = e as CompilationError;
      expect(err.message).toMatch(/CELL_COMPILATION_FAILED/);
      expect(err.details.violations.some(v => v.why.includes("maxBytes") || v.why.includes("bytes"))).toBe(true);
    }
  });

  it("budget: required facts over → CompilationError", () => {
    const input = happyInput({
      facts: [
        { value: "fact 1", classification: "PUBLIC", required: true },
        { value: "fact 2", classification: "PUBLIC", required: true },
        { value: "fact 3", classification: "PUBLIC", required: true },
      ],
      budget: { ...happyInput().budget, maxFacts: 2 },
    });
    expect(() => compileCell(input)).toThrow(CompilationError);
    try {
      compileCell(input);
    } catch (e) {
      const err = e as CompilationError;
      expect(err.message).toMatch(/CELL_COMPILATION_FAILED/);
      expect(err.details.violations.some(v => v.why.includes("maxFacts"))).toBe(true);
    }
  });

  it("clearance above maximumClearance → CompilationError", () => {
    const input = happyInput({
      clearance: "LEVEL_4",
      budget: { ...happyInput().budget, maximumClearance: "LEVEL_3" },
    });
    expect(() => compileCell(input)).toThrow(CompilationError);
    try {
      compileCell(input);
    } catch (e) {
      const err = e as CompilationError;
      expect(err.message).toMatch(/CELL_COMPILATION_FAILED/);
      expect(err.details.violations.some(v => v.item === "clearance")).toBe(true);
    }
  });

  it("invalid path candidate (../x) excluded, never included", () => {
    const input = happyInput({
      candidates: [
        { path: "../x", classification: "PUBLIC", reason: "outside", required: false },
        { path: "src/valid.ts", classification: "TECHNICAL", reason: "code", required: true },
      ],
    });
    const result = compileCell(input);
    const decision = result.explanation.find(d => d.item === "../x");
    expect(decision).toBeDefined();
    expect(decision!.included).toBe(false);
    expect(decision!.reason).toBe("invalid path");
    expect(result.spec.context.files.every(f => f.path !== "../x")).toBe(true);
  });

  it("explanation lists mission description as excluded", () => {
    const result = compileCell(happyInput());
    const mission = result.explanation.find(d => d.item === "mission description");
    expect(mission).toBeDefined();
    expect(mission!.included).toBe(false);
    expect(mission!.reason).toBe("mission knowledge stays with the orchestrator");
  });

  it("deterministic: same input → identical spec JSON string twice", () => {
    const input = { ...happyInput(), createdAt: "2026-11-19T00:00:00.000Z" };
    const result1 = compileCell(input);
    const result2 = compileCell(input);
    expect(JSON.stringify(result1.spec)).toBe(JSON.stringify(result2.spec));
  });

  it("exposure estimate matches context counts", () => {
    const result = compileCell(happyInput());
    expect(result.exposureEstimate.files).toBe(result.spec.context.files.length);
    expect(result.exposureEstimate.facts).toBe(result.spec.context.facts.length);
    expect(result.exposureEstimate.interfaces).toBe(result.spec.context.interfaces?.length ?? 0);
  });

  it("package.json is never excluded by default exclusions", () => {
    const input = happyInput({
      candidates: [
        { path: "package.json", classification: "PUBLIC", reason: "essential", required: true },
      ],
      facts: [],
    });
    const result = compileCell(input);
    expect(result.spec.context.files.some(f => f.path === "package.json")).toBe(true);
  });

  it("default exclusion patterns cover README, .md, .env, .sqlite, .git, package-lock, tsconfig", () => {
    const input = happyInput({
      candidates: [
        { path: "README.md", classification: "PUBLIC", reason: "doc", required: false },
        { path: "README.txt", classification: "PUBLIC", reason: "doc", required: false },
        { path: "docs/api.md", classification: "PUBLIC", reason: "doc", required: false },
        { path: ".env.local", classification: "PUBLIC", reason: "env", required: false },
        { path: "data.db.sqlite", classification: "PUBLIC", reason: "db", required: false },
        { path: ".git/config", classification: "PUBLIC", reason: "git", required: false },
        { path: "package-lock.json", classification: "PUBLIC", reason: "lock", required: false },
        { path: "tsconfig.json", classification: "PUBLIC", reason: "tsc", required: false },
        { path: "tsconfig.test.json", classification: "PUBLIC", reason: "tsc test", required: false },
      ],
      facts: [],
      interfaces: [],
    });
    const result = compileCell(input);
    const candidateItems = result.explanation.filter(
      d => d.item !== "mission description" && d.item !== "API endpoint is /v1/feature" && d.item !== "team uses vitest"
    );
    for (const d of candidateItems) {
      expect(d.included).toBe(false);
      expect(d.reason).toBe("non-essential");
    }
  });

  it("required default-excluded patterns are still included", () => {
    const input = happyInput({
      candidates: [
        { path: "README.md", classification: "PUBLIC", reason: "critical doc", required: true },
        { path: ".env", classification: "PUBLIC", reason: "config", required: true },
      ],
      facts: [],
      interfaces: [],
    });
    const result = compileCell(input);
    expect(result.spec.context.files.some(f => f.path === "README.md")).toBe(true);
    expect(result.spec.context.files.some(f => f.path === ".env")).toBe(true);
  });
});