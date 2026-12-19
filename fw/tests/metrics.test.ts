import { describe, expect, it } from "vitest";
import { computeCellMetrics, summarizeMetrics } from "../src/metrics.js";
import type { CellSpec } from "../src/types.js";

function baseSpec(overrides: Partial<CellSpec> = {}): CellSpec {
  return {
    id: "cell-test",
    task: { objective: "test", acceptanceCriteria: [] },
    context: { files: [], facts: [] },
    policy: { clearance: "LEVEL_1", network: "none", shell: "none", git: "none", filesystem: "cell-only" },
    provenance: { missionId: "m", createdAt: "2026-01-01T00:00:00Z" },
    ...overrides,
  };
}

describe("computeCellMetrics", () => {
  it("classification counts across files, facts, and interfaces", () => {
    const spec = baseSpec({
      context: {
        files: [
          { kind: "file", path: "a.ts", classification: "PUBLIC" },
          { kind: "file", path: "b.ts", classification: "PUBLIC" },
          { kind: "file", path: "c.ts", classification: "TECHNICAL" },
        ],
        facts: [
          { kind: "fact", value: "x", classification: "TECHNICAL" },
          { kind: "fact", value: "y", classification: "BUSINESS_SENSITIVE" },
        ],
        interfaces: [
          { kind: "interface", name: "I", content: "i", classification: "PUBLIC" },
        ],
      },
    });
    const m = computeCellMetrics(spec, {}, 0);
    expect(m.exposure.classificationCounts).toEqual({
      PUBLIC: 3,
      TECHNICAL: 2,
      BUSINESS_SENSITIVE: 1,
    });
  });

  it("authority score: all-off is 0", () => {
    const spec = baseSpec({
      policy: { clearance: "LEVEL_0", network: "none", shell: "none", git: "none", filesystem: "cell-only" },
      context: { files: [{ kind: "file", path: "a.ts", classification: "PUBLIC" }], facts: [] },
    });
    const m = computeCellMetrics(spec, {}, 0);
    expect(m.authority.score).toBe(0);
    expect(m.authority.network).toBe(false);
    expect(m.authority.shell).toBe(false);
    expect(m.authority.git).toBe(false);
    expect(m.authority.credentials).toBe(false);
  });

  it("authority score: all-on is 4", () => {
    const spec = baseSpec({
      policy: { clearance: "LEVEL_5", network: "full", shell: "full", git: "full", filesystem: "cell-only" },
      context: { files: [{ kind: "file", path: "a.ts", classification: "CREDENTIAL" }], facts: [] },
    });
    const m = computeCellMetrics(spec, {}, 0);
    expect(m.authority.score).toBe(4);
    expect(m.authority.network).toBe(true);
    expect(m.authority.shell).toBe(true);
    expect(m.authority.git).toBe(true);
    expect(m.authority.credentials).toBe(true);
  });

  it("credentials detection via CREDENTIAL classification", () => {
    const spec = baseSpec({
      policy: { clearance: "LEVEL_0", network: "none", shell: "none", git: "none", filesystem: "cell-only" },
      context: { files: [{ kind: "file", path: "secret.txt", classification: "CREDENTIAL" }], facts: [] },
    });
    const m = computeCellMetrics(spec, {}, 5);
    expect(m.authority.credentials).toBe(true);
    expect(m.exposure.secretsPresent).toBe(5);
  });

  it("credentials detection via SECRET classification", () => {
    const spec = baseSpec({
      policy: { clearance: "LEVEL_0", network: "none", shell: "none", git: "none", filesystem: "cell-only" },
      context: { files: [], facts: [{ kind: "fact", value: "api-key", classification: "SECRET" }] },
    });
    const m = computeCellMetrics(spec, {}, 3);
    expect(m.authority.credentials).toBe(true);
    expect(m.exposure.secretsPresent).toBe(3);
  });
});

describe("summarizeMetrics", () => {
  it("empty list returns zeros", () => {
    const s = summarizeMetrics([]);
    expect(s).toEqual({
      totalFiles: 0,
      totalBytes: 0,
      maxAuthorityScore: 0,
      cellsWithNetwork: 0,
      cellsWithCredentials: 0,
      averageFilesPerCell: 0,
    });
  });

  it("mixed list aggregates correctly", () => {
    const cells = [
      {
        cellId: "a",
        exposure: { files: 3, bytes: 100, facts: 0, interfaces: 0, classificationCounts: {}, secretsPresent: 0 },
        authority: { network: true, shell: true, git: true, credentials: true, score: 4 },
      },
      {
        cellId: "b",
        exposure: { files: 1, bytes: 50, facts: 0, interfaces: 0, classificationCounts: {}, secretsPresent: 0 },
        authority: { network: false, shell: false, git: false, credentials: false, score: 0 },
      },
      {
        cellId: "c",
        exposure: { files: 5, bytes: 200, facts: 0, interfaces: 0, classificationCounts: {}, secretsPresent: 0 },
        authority: { network: true, shell: false, git: true, credentials: true, score: 3 },
      },
    ];
    const s = summarizeMetrics(cells);
    expect(s.totalFiles).toBe(9);
    expect(s.totalBytes).toBe(350);
    expect(s.maxAuthorityScore).toBe(4);
    expect(s.cellsWithNetwork).toBe(2);
    expect(s.cellsWithCredentials).toBe(2);
    expect(s.averageFilesPerCell).toBe(3);
  });
});