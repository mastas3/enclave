import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import os from "node:os";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hashSpec, hashCellDir, writeExecutionRecord } from "../src/hash.js";
import type { ExecutionRecord } from "../src/hash.js";
import type { CellSpec } from "../src/types.js";

let tmpDir: string;

beforeEach(() => {
  tmpDir = mkdtempSync(join(os.tmpdir(), "hash-test-"));
});

afterEach(() => {
  rmSync(tmpDir, { recursive: true, force: true });
});

const baseSpec: CellSpec = {
  id: "cell-1",
  task: { objective: "Do something", acceptanceCriteria: ["criterion 1"] },
  context: {
    files: [{ kind: "file", path: "src/main.ts", classification: "TECHNICAL" }],
    facts: [{ kind: "fact", value: "some fact", classification: "PUBLIC" }],
  },
  policy: {
    clearance: "LEVEL_0",
    network: "none",
    shell: "none",
    git: "none",
    filesystem: "cell-only",
  },
  provenance: { missionId: "mission-1", createdAt: "2026-09-14T10:00:00.000Z" },
};

describe("hashSpec", () => {
  it("is stable across key reordering", () => {
    const reversed: CellSpec = {
      provenance: { missionId: baseSpec.provenance.missionId, createdAt: baseSpec.provenance.createdAt },
      policy: { ...baseSpec.policy },
      context: {
        facts: [...baseSpec.context.facts],
        files: [...baseSpec.context.files],
      },
      task: { objective: baseSpec.task.objective, acceptanceCriteria: [...baseSpec.task.acceptanceCriteria] },
      id: baseSpec.id,
    };
    expect(hashSpec(baseSpec)).toBe(hashSpec(reversed));
  });

  it("produces different hashes for different specs", () => {
    const modified = { ...baseSpec, id: "cell-2" };
    expect(hashSpec(baseSpec)).not.toBe(hashSpec(modified));
  });

  it("is deterministic", () => {
    expect(hashSpec(baseSpec)).toBe(hashSpec(baseSpec));
  });
});

describe("hashCellDir", () => {
  it("hashes file contents deterministically", async () => {
    writeFileSync(join(tmpDir, "a.txt"), "hello");
    const h1 = await hashCellDir(tmpDir);
    const h2 = await hashCellDir(tmpDir);
    expect(h1).toBe(h2);
  });

  it("changes when file content changes", async () => {
    writeFileSync(join(tmpDir, "a.txt"), "hello");
    const h1 = await hashCellDir(tmpDir);
    writeFileSync(join(tmpDir, "a.txt"), "world");
    const h2 = await hashCellDir(tmpDir);
    expect(h1).not.toBe(h2);
  });

  it("changes when a file is added", async () => {
    writeFileSync(join(tmpDir, "a.txt"), "hello");
    const h1 = await hashCellDir(tmpDir);
    writeFileSync(join(tmpDir, "b.txt"), "more");
    const h2 = await hashCellDir(tmpDir);
    expect(h1).not.toBe(h2);
  });

  it("throws on symlinks inside the directory", async () => {
    writeFileSync(join(tmpDir, "target.txt"), "content");
    symlinkSync(join(tmpDir, "target.txt"), join(tmpDir, "link.txt"));
    await expect(hashCellDir(tmpDir)).rejects.toThrow(/Symlink not allowed/);
  });

  it("skips .home top-level directory", async () => {
    mkdirSync(join(tmpDir, ".home"));
    writeFileSync(join(tmpDir, ".home", "secret.txt"), "secret");
    writeFileSync(join(tmpDir, "a.txt"), "hello");
    const noHome = await hashCellDir(tmpDir);
    rmSync(join(tmpDir, ".home"), { recursive: true });
    const withoutHome = await hashCellDir(tmpDir);
    expect(noHome).toBe(withoutHome);
  });

  it("includes nested files in subdirectories", async () => {
    mkdirSync(join(tmpDir, "sub"), { recursive: true });
    writeFileSync(join(tmpDir, "sub", "nested.txt"), "nested");
    writeFileSync(join(tmpDir, "root.txt"), "root");
    const h = await hashCellDir(tmpDir);
    expect(h).toBeTruthy();
    expect(h).toHaveLength(64);
  });

  it("is affected by nested file changes", async () => {
    mkdirSync(join(tmpDir, "sub"), { recursive: true });
    writeFileSync(join(tmpDir, "sub", "nested.txt"), "nested");
    const h1 = await hashCellDir(tmpDir);
    writeFileSync(join(tmpDir, "sub", "nested.txt"), "changed");
    const h2 = await hashCellDir(tmpDir);
    expect(h1).not.toBe(h2);
  });
});

describe("writeExecutionRecord", () => {
  const record: ExecutionRecord = {
    cellId: "cell-1",
    specHash: "abc123",
    contentHash: "def456",
    startedAt: "2026-09-14T10:00:00.000Z",
    policy: baseSpec.policy,
  };

  it("writes execution.json and returns absolute path", () => {
    const filePath = writeExecutionRecord(tmpDir, record);
    expect(existsSync(filePath)).toBe(true);
    expect(filePath).toBe(join(tmpDir, "execution.json"));
    const written = JSON.parse(readFileSync(filePath, "utf8")) as ExecutionRecord;
    expect(written).toEqual(record);
  });

  it("creates intermediate directories", () => {
    const nested = join(tmpDir, "a", "b", "c");
    const filePath = writeExecutionRecord(nested, record);
    expect(existsSync(filePath)).toBe(true);
  });

  it("accepts identical rewrite", () => {
    writeExecutionRecord(tmpDir, record);
    writeExecutionRecord(tmpDir, record);
    const written = JSON.parse(readFileSync(join(tmpDir, "execution.json"), "utf8")) as ExecutionRecord;
    expect(written).toEqual(record);
  });

  it("throws on differing specHash", () => {
    writeExecutionRecord(tmpDir, record);
    expect(() => writeExecutionRecord(tmpDir, { ...record, specHash: "xyz999" })).toThrow(/Immutable/);
  });

  it("throws on differing contentHash", () => {
    writeExecutionRecord(tmpDir, record);
    expect(() => writeExecutionRecord(tmpDir, { ...record, contentHash: "xyz999" })).toThrow(/Immutable/);
  });
});