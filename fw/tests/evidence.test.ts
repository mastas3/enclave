import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  EvidenceError, appendEvidence, readEvidence, summarizeEvidence, validateEvidence,
} from "../src/evidence.js";
import type { EvidenceRecord } from "../src/evidence.js";

const scratch = fileURLToPath(new URL("./tmp/", import.meta.url));
let directory: string;

beforeEach(() => {
  mkdirSync(scratch, { recursive: true });
  directory = mkdtempSync(join(scratch, "evidence-"));
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

const full: EvidenceRecord = {
  missionId: "mission-1",
  source: "https://example.com/data",
  fetchedAt: "2026-09-14T10:00:00.000Z",
  termsUrl: "https://example.com/terms",
  license: "CC-BY-4.0",
  risk: "licensed",
  sha256: "abc123",
  note: "Scraped public dataset",
};
const minimal: EvidenceRecord = {
  missionId: "mission-1",
  source: "https://example.org/other",
  fetchedAt: "2026-09-14T13:00:00+03:00",
  risk: "public",
};

describe("evidence", () => {
  it("appends and reads back records through JSONL", () => {
    const file = appendEvidence(directory, full);
    appendEvidence(directory, minimal);
    expect(file).toBe(join(directory, "evidence.jsonl"));
    const records = readEvidence(file);
    expect(records).toEqual([full, minimal]);
  });

  it("creates mode 0600 evidence file", () => {
    const file = appendEvidence(directory, minimal);
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it("returns an empty list for a missing file", () => {
    expect(readEvidence(join(directory, "missing.jsonl"))).toEqual([]);
  });

  it("skips blank lines and keeps valid records", () => {
    const file = join(directory, "evidence.jsonl");
    writeFileSync(file, `\n${JSON.stringify(minimal)}\n\n${JSON.stringify(full)}\n\n`);
    expect(readEvidence(file)).toEqual([minimal, full]);
  });

  it.each([
    ["an array", "[1]"],
    ["a bare string", "\"x\""],
    ["null", "null"],
  ])("rejects a line that is %s", (_label, content) => {
    const file = join(directory, "evidence.jsonl");
    writeFileSync(file, `${JSON.stringify(minimal)}\n${content}\n`);
    expect(() => readEvidence(file)).toThrow(EvidenceError);
    expect(() => readEvidence(file)).toThrow(/line 2/);
  });

  it("rejects non-string fields with the line number", () => {
    const file = join(directory, "evidence.jsonl");
    writeFileSync(file, `${JSON.stringify({ ...full, missionId: 7 })}\n`);
    expect(() => readEvidence(file)).toThrow(/line 1: missionId must be a string/);
    writeFileSync(file, `${JSON.stringify({ ...full, license: 42 })}\n`);
    expect(() => readEvidence(file)).toThrow(/line 1: license must be a string/);
  });

  it("rejects a record missing a required field", () => {
    const file = join(directory, "evidence.jsonl");
    const { risk: _risk, ...withoutRisk } = full;
    writeFileSync(file, `${JSON.stringify(withoutRisk)}\n`);
    expect(() => readEvidence(file)).toThrow(/line 1: risk must be a string/);
  });

  it.each(["yesterday", "2026-09-14", "2026-09-14T10:00:00", "2026-99-14T10:00:00Z"])(
    "rejects invalid timestamps: %s",
    (fetchedAt) => {
      expect(() => validateEvidence({ ...full, fetchedAt })).toThrow(EvidenceError);
      expect(() => appendEvidence(directory, { ...full, fetchedAt })).toThrow(EvidenceError);
      expect(existsSync(join(directory, "evidence.jsonl"))).toBe(false);
    },
  );

  it("rejects an empty source", () => {
    expect(() => validateEvidence({ ...full, source: "  " })).toThrow(EvidenceError);
  });

  it("rejects an empty missionId", () => {
    expect(() => validateEvidence({ ...full, missionId: "" })).toThrow(EvidenceError);
  });

  it("rejects unknown risk tags", () => {
    expect(() => validateEvidence({ ...full, risk: "unknown" as EvidenceRecord["risk"] })).toThrow(EvidenceError);
  });

  it("summarizes totals, risk counts and unique sorted sources", () => {
    const summary = summarizeEvidence([
      { ...full, source: "https://b.example" },
      { ...minimal, source: "https://a.example" },
      { ...full, source: "https://a.example", risk: "personal-data" },
    ]);
    expect(summary.total).toBe(3);
    expect(summary.byRisk).toEqual({
      "public": 1,
      "tos-gray": 0,
      "licensed": 1,
      "leaked": 0,
      "personal-data": 1,
    });
    expect(summary.sources).toEqual(["https://a.example", "https://b.example"]);
  });
});
