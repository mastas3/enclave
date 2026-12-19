import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AuditLog } from "../src/audit.js";
import {
  SENSITIVITY_ORDER, isMoreSensitive, initialProvenance, combineProvenance,
  transformProvenance, declassify, effectiveClassification,
} from "../src/provenance.js";
import type { Provenance, ProvenanceSource } from "../src/provenance.js";

const scratch = fileURLToPath(new URL("../.test-tmp/", import.meta.url));
let directory: string;

beforeEach(() => {
  mkdirSync(scratch, { recursive: true });
  directory = mkdtempSync(join(scratch, "provenance-"));
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

const technical: ProvenanceSource = { item: "api-spec", classification: "TECHNICAL" };
const business: ProvenanceSource = { item: "revenue-report", classification: "BUSINESS_SENSITIVE" };
const secret: ProvenanceSource = { item: "crypto-key", classification: "SECRET" };

function captureAt(p: Provenance): string {
  return p.declassified![p.declassified!.length - 1]!.at;
}

describe("SENSITIVITY_ORDER", () => {
  it("has all classifications in the specified order", () => {
    expect(SENSITIVITY_ORDER).toEqual([
      "PUBLIC", "TECHNICAL", "PROJECT_INTERNAL", "BUSINESS_SENSITIVE",
      "PERSONAL_DATA", "IDENTITY", "SECRET", "CREDENTIAL", "MISSION_SECRET",
    ]);
  });
});

describe("isMoreSensitive", () => {
  it("returns false for equal classifications", () => {
    expect(isMoreSensitive("PUBLIC", "PUBLIC")).toBe(false);
    expect(isMoreSensitive("SECRET", "SECRET")).toBe(false);
  });
  it("returns false when a is less sensitive than b", () => {
    expect(isMoreSensitive("TECHNICAL", "BUSINESS_SENSITIVE")).toBe(false);
    expect(isMoreSensitive("PUBLIC", "CREDENTIAL")).toBe(false);
  });
  it("returns true when a is more sensitive than b", () => {
    expect(isMoreSensitive("BUSINESS_SENSITIVE", "TECHNICAL")).toBe(true);
    expect(isMoreSensitive("MISSION_SECRET", "PUBLIC")).toBe(true);
  });
});

describe("initialProvenance", () => {
  it("most sensitive source dominates", () => {
    const p = initialProvenance([technical, business]);
    expect(p.classification).toBe("BUSINESS_SENSITIVE");
    expect(p.sources).toHaveLength(2);
    expect(p.transformations).toHaveLength(0);
    expect(p.declassified).toBeUndefined();
  });

  it("empty sources returns PUBLIC", () => {
    const p = initialProvenance([]);
    expect(p.classification).toBe("PUBLIC");
    expect(p.sources).toHaveLength(0);
  });

  it("preserves all sources", () => {
    const p = initialProvenance([technical, business, secret]);
    expect(p.classification).toBe("SECRET");
    expect(p.sources).toEqual([technical, business, secret]);
  });
});

describe("combineProvenance", () => {
  it("BUSINESS_SENSITIVE + TECHNICAL → BUSINESS_SENSITIVE", () => {
    const a = initialProvenance([business]);
    const b = initialProvenance([technical]);
    const combined = combineProvenance([a, b]);
    expect(combined.classification).toBe("BUSINESS_SENSITIVE");
  });

  it("unions sources from all parts", () => {
    const a = initialProvenance([technical]);
    const b = initialProvenance([business]);
    const combined = combineProvenance([a, b]);
    expect(combined.sources).toHaveLength(2);
    expect(combined.sources).toEqual(expect.arrayContaining([technical, business]));
  });

  it("concatenates transformations", () => {
    const a = transformProvenance(initialProvenance([technical]), { op: "encrypt", at: "T1" });
    const b = transformProvenance(initialProvenance([business]), { op: "summarize", at: "T2" });
    const combined = combineProvenance([a, b]);
    expect(combined.transformations).toHaveLength(2);
    expect(combined.transformations[0]!.op).toBe("encrypt");
    expect(combined.transformations[1]!.op).toBe("summarize");
  });
});

describe("transformProvenance", () => {
  it("appends transformation record", () => {
    const p = initialProvenance([business]);
    const t = { op: "redact", at: "2026-09-15T12:00:00.000Z", note: "removed PII" };
    const result = transformProvenance(p, t);
    expect(result.transformations).toHaveLength(1);
    expect(result.transformations[0]).toEqual(t);
  });

  it("does not dilute sensitivity (secret input stays SECRET)", () => {
    const p = initialProvenance([secret]);
    const t = { op: "summarize", at: "2026-09-15T12:00:00.000Z" };
    const result = transformProvenance(p, t);
    expect(result.classification).toBe("SECRET");
  });

  it("preserves prior declassified entries through transform", () => {
    const p = initialProvenance([business]);
    const d = declassify({ provenance: p, to: "TECHNICAL", reason: "sanitized", approvedBy: "admin" });
    const t = { op: "format", at: "2026-09-15T12:00:00.000Z" };
    const result = transformProvenance(d, t);
    // transform re-propagates from sources, so classification reverts to most sensitive source
    expect(result.classification).toBe("BUSINESS_SENSITIVE");
    expect(result.declassified).toHaveLength(1);
  });
});

describe("declassify", () => {
  it("happy path lowers classification, keeps sources, adds record", () => {
    const p = initialProvenance([business]);
    const result = declassify({ provenance: p, to: "TECHNICAL", reason: "Data anonymized", approvedBy: "auditor" });
    expect(result.classification).toBe("TECHNICAL");
    expect(result.sources).toEqual([business]);
    expect(result.declassified).toHaveLength(1);
    const entry = result.declassified![0]!;
    expect(entry.from).toBe("BUSINESS_SENSITIVE");
    expect(entry.to).toBe("TECHNICAL");
    expect(entry.reason).toBe("Data anonymized");
    expect(entry.approvedBy).toBe("auditor");
    expect(typeof entry.at).toBe("string");
  });

  it("throws on empty reason", () => {
    const p = initialProvenance([business]);
    expect(() => declassify({ provenance: p, to: "TECHNICAL", reason: "  ", approvedBy: "auditor" })).toThrow();
  });

  it("throws on empty approvedBy", () => {
    const p = initialProvenance([business]);
    expect(() => declassify({ provenance: p, to: "TECHNICAL", reason: "ok", approvedBy: "" })).toThrow();
  });

  it("throws when to is not strictly less sensitive (same level)", () => {
    const p = initialProvenance([business]);
    expect(() => declassify({ provenance: p, to: "BUSINESS_SENSITIVE", reason: "no change", approvedBy: "auditor" })).toThrow();
  });

  it("throws when to is more sensitive (raising)", () => {
    const p = initialProvenance([technical]);
    expect(() => declassify({ provenance: p, to: "SECRET", reason: "upgrade", approvedBy: "auditor" })).toThrow();
  });

  it("audited via AuditLog writes redactions.jsonl", () => {
    const log = new AuditLog(directory);
    const p = initialProvenance([business]);
    declassify({ provenance: p, to: "TECHNICAL", reason: "Anonymized", approvedBy: "reviewer" }, log);
    const content = readFileSync(join(directory, "redactions.jsonl"), "utf8");
    const records = content.trimEnd().split("\n").map(l => JSON.parse(l) as { kind: string; item: string; detail: string; at: string });
    expect(records).toHaveLength(1);
    expect(records[0]!.kind).toBe("classification");
    expect(records[0]!.item).toBe("TECHNICAL");
    expect(records[0]!.detail).toMatch(/from BUSINESS_SENSITIVE to TECHNICAL: Anonymized \(reviewer\)/);
    expect(new Date(records[0]!.at).toISOString()).toBe(records[0]!.at);
  });

  it("double declassification allowed (BUSINESS_SENSITIVE → TECHNICAL → PUBLIC)", () => {
    const p = initialProvenance([business]);
    const first = declassify({ provenance: p, to: "TECHNICAL", reason: "step 1", approvedBy: "alice" });
    const second = declassify({ provenance: first, to: "PUBLIC", reason: "step 2", approvedBy: "bob" });
    expect(second.classification).toBe("PUBLIC");
    expect(second.declassified).toHaveLength(2);
    expect(second.declassified![0]!.from).toBe("BUSINESS_SENSITIVE");
    expect(second.declassified![0]!.to).toBe("TECHNICAL");
    expect(second.declassified![1]!.from).toBe("TECHNICAL");
    expect(second.declassified![1]!.to).toBe("PUBLIC");
  });

  it("preserves sources and transformations through declassification", () => {
    const p = initialProvenance([business, technical]);
    const t = { op: "filter", at: "2026-09-15T12:00:00.000Z" };
    const transformed = transformProvenance(p, t);
    const result = declassify({ provenance: transformed, to: "TECHNICAL", reason: "Approved release", approvedBy: "admin" });
    expect(result.sources).toHaveLength(2);
    expect(result.transformations).toHaveLength(1);
  });
});

describe("effectiveClassification", () => {
  it("returns the classification field", () => {
    const p = initialProvenance([business]);
    expect(effectiveClassification(p)).toBe("BUSINESS_SENSITIVE");
  });
});