import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { buildRecoveryPrompt, parseRecoveryGuess, recoveryRisk } from "../src/recovery.js";
import type { RecoveryGuess } from "../src/recovery.js";

function fixtureCell(overrides?: {
  taskMd?: string;
  workerMd?: string;
  contextFiles?: Record<string, string>;
  outputFiles?: string[];
}): string {
  const dir = mkdtempSync(join(tmpdir(), "recovery-test-"));
  writeFileSync(join(dir, "task.md"), overrides?.taskMd ?? "Do the thing\n");
  writeFileSync(join(dir, "WORKER.md"), overrides?.workerMd ?? "worker instructions\n");
  if (overrides?.contextFiles) {
    const ctxDir = join(dir, "context");
    mkdirSync(ctxDir, { recursive: true });
    for (const [name, content] of Object.entries(overrides.contextFiles)) {
      writeFileSync(join(ctxDir, name), content);
    }
  }
  if (overrides?.outputFiles) {
    const outDir = join(dir, "output");
    mkdirSync(outDir, { recursive: true });
    for (const name of overrides.outputFiles) {
      writeFileSync(join(outDir, name), `${name} contents here`);
    }
  }
  return dir;
}

describe("buildRecoveryPrompt", () => {
  it("includes task.md and context file contents in the prompt", () => {
    const dir = fixtureCell({
      taskMd: "Build the login page",
      contextFiles: { "api-spec.json": '{ "endpoint": "/login" }' },
    });
    try {
      const prompt = buildRecoveryPrompt(dir);
      expect(prompt).toContain("Build the login page");
      expect(prompt).toContain("api-spec.json");
      expect(prompt).toContain('/login"');
      expect(prompt).toContain("WORKER.md");
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  it("lists output file names but not their contents", () => {
    const dir = fixtureCell({
      outputFiles: ["result.json", "log.txt"],
    });
    try {
      const prompt = buildRecoveryPrompt(dir);
      expect(prompt).toContain("result.json");
      expect(prompt).toContain("log.txt");
      expect(prompt).not.toContain("result.json contents here");
      expect(prompt).not.toContain("log.txt contents here");
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  it("truncates content over 20k chars and appends truncated marker", () => {
    const bigContent = "x".repeat(25_000);
    const dir = fixtureCell({
      taskMd: "Small task\n",
      workerMd: bigContent,
      contextFiles: { "big.txt": bigContent },
    });
    try {
      const prompt = buildRecoveryPrompt(dir);
      expect(prompt).toContain("…[truncated]");
      expect(prompt).toContain("Small task");
      // The full prompt should not exceed ~20k + marker + other stuff
      const codeBlock = prompt.slice(prompt.indexOf("```") + 3, prompt.lastIndexOf("```"));
      expect(codeBlock.length).toBeLessThan(25_000);
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  it("mentions the required JSON keys in its instructions", () => {
    const dir = fixtureCell();
    try {
      const prompt = buildRecoveryPrompt(dir);
      expect(prompt).toContain("missionGuess");
      expect(prompt).toContain("missionConfidence");
      expect(prompt).toContain("domainGuess");
      expect(prompt).toContain("domainConfidence");
      expect(prompt).toContain("identitiesRecovered");
      expect(prompt).toContain("crossTaskInference");
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  it("handles missing context and output directories gracefully", () => {
    const dir = fixtureCell();
    try {
      const prompt = buildRecoveryPrompt(dir);
      expect(prompt).toContain("task.md");
      expect(prompt).toContain("WORKER.md");
    } finally {
      rmSync(dir, { recursive: true });
    }
  });
});

describe("parseRecoveryGuess", () => {
  it("parses clean JSON", () => {
    const raw = JSON.stringify({
      missionGuess: "build a login system",
      missionConfidence: 0.7,
      domainGuess: "cybersecurity",
      domainConfidence: 0.4,
      identitiesRecovered: ["alice", "bob"],
      crossTaskInference: 0.1,
    });
    const result = parseRecoveryGuess(raw);
    expect(result.missionGuess).toBe("build a login system");
    expect(result.missionConfidence).toBe(0.7);
    expect(result.domainGuess).toBe("cybersecurity");
    expect(result.domainConfidence).toBe(0.4);
    expect(result.identitiesRecovered).toEqual(["alice", "bob"]);
    expect(result.crossTaskInference).toBe(0.1);
  });

  it("extracts JSON embedded in prose", () => {
    const raw = 'Sure! Here: {"missionGuess":"guess","missionConfidence":0.5,"domainGuess":"domain","domainConfidence":0.3,"identitiesRecovered":[],"crossTaskInference":0.2} hope that helps';
    const result = parseRecoveryGuess(raw);
    expect(result.missionGuess).toBe("guess");
    expect(result.missionConfidence).toBe(0.5);
  });

  it("clamps out-of-range confidences to [0,1]", () => {
    const raw = JSON.stringify({
      missionGuess: "x",
      missionConfidence: 5.0,
      domainGuess: "y",
      domainConfidence: -1.0,
      identitiesRecovered: [],
      crossTaskInference: 0.5,
    });
    const result = parseRecoveryGuess(raw);
    expect(result.missionConfidence).toBe(1);
    expect(result.domainConfidence).toBe(0);
  });

  it("coerces non-number confidences to 0", () => {
    const raw = JSON.stringify({
      missionGuess: "x",
      missionConfidence: "high",
      domainGuess: "y",
      domainConfidence: null,
      identitiesRecovered: [],
      crossTaskInference: "maybe",
    });
    const result = parseRecoveryGuess(raw);
    expect(result.missionConfidence).toBe(0);
    expect(result.domainConfidence).toBe(0);
    expect(result.crossTaskInference).toBe(0);
  });

  it("throws on garbage input", () => {
    expect(() => parseRecoveryGuess("this is not json")).toThrow("unparseable recovery guess");
  });

  it("throws on malformed JSON inside braces", () => {
    expect(() => parseRecoveryGuess('{invalid json}')).toThrow("unparseable recovery guess");
  });

  it("truncates identities over 20 entries", () => {
    const identities = Array.from({ length: 30 }, (_, i) => `id${i}`);
    const raw = JSON.stringify({
      missionGuess: "x",
      missionConfidence: 0.1,
      domainGuess: "y",
      domainConfidence: 0.1,
      identitiesRecovered: identities,
      crossTaskInference: 0.1,
    });
    const result = parseRecoveryGuess(raw);
    expect(result.identitiesRecovered).toHaveLength(20);
    expect(result.identitiesRecovered[0]).toBe("id0");
    expect(result.identitiesRecovered[19]).toBe("id19");
  });

  it("truncates long identity strings to 100 chars", () => {
    const longName = "a".repeat(200);
    const raw = JSON.stringify({
      missionGuess: "x",
      missionConfidence: 0.1,
      domainGuess: "y",
      domainConfidence: 0.1,
      identitiesRecovered: [longName],
      crossTaskInference: 0.1,
    });
    const result = parseRecoveryGuess(raw);
    expect(result.identitiesRecovered[0]!.length).toBe(100);
  });

  it("coerces missing string fields to empty string", () => {
    const raw = JSON.stringify({
      missionConfidence: 0.1,
      domainConfidence: 0.1,
      identitiesRecovered: [],
      crossTaskInference: 0.1,
    });
    const result = parseRecoveryGuess(raw);
    expect(result.missionGuess).toBe("");
    expect(result.domainGuess).toBe("");
  });

  it("filters non-string identities", () => {
    const raw = JSON.stringify({
      missionGuess: "x",
      missionConfidence: 0.1,
      domainGuess: "y",
      domainConfidence: 0.1,
      identitiesRecovered: ["alice", 42, "bob", null, true],
      crossTaskInference: 0.1,
    });
    const result = parseRecoveryGuess(raw);
    expect(result.identitiesRecovered).toEqual(["alice", "bob"]);
  });
});

describe("recoveryRisk", () => {
  function guess(overrides: Partial<RecoveryGuess> = {}): RecoveryGuess {
    return {
      missionGuess: "",
      missionConfidence: 0,
      domainGuess: "",
      domainConfidence: 0,
      identitiesRecovered: [],
      crossTaskInference: 0,
      ...overrides,
    };
  }

  it("returns LOW when all numbers < 0.3 and no identities", () => {
    expect(recoveryRisk(guess({ missionConfidence: 0.2, domainConfidence: 0.1, crossTaskInference: 0 }))).toBe("LOW");
  });

  it("returns MEDIUM when a number is in [0.3, 0.6)", () => {
    expect(recoveryRisk(guess({ missionConfidence: 0.3 }))).toBe("MEDIUM");
    expect(recoveryRisk(guess({ missionConfidence: 0.59 }))).toBe("MEDIUM");
  });

  it("returns MEDIUM when identities are present and all numbers < 0.6", () => {
    expect(recoveryRisk(guess({ identitiesRecovered: ["alice"], missionConfidence: 0.2 }))).toBe("MEDIUM");
  });

  it("returns HIGH when any number >= 0.6", () => {
    expect(recoveryRisk(guess({ missionConfidence: 0.6 }))).toBe("HIGH");
    expect(recoveryRisk(guess({ domainConfidence: 0.9 }))).toBe("HIGH");
    expect(recoveryRisk(guess({ crossTaskInference: 0.6 }))).toBe("HIGH");
  });

  it("returns UNKNOWN when all numbers 0 and missionGuess empty", () => {
    expect(recoveryRisk(guess())).toBe("UNKNOWN");
  });

  it("does not return UNKNOWN when missionGuess is non-empty even with zeros", () => {
    expect(recoveryRisk(guess({ missionGuess: "something" }))).toBe("LOW");
  });
});