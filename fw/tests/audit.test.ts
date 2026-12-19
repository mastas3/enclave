import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AuditLog } from "../src/index.js";
import type { ExposureRecord, RedactionRecord } from "../src/index.js";

const scratch = fileURLToPath(new URL("../.test-tmp/", import.meta.url));
let directory: string;

beforeEach(() => {
  mkdirSync(scratch, { recursive: true });
  directory = mkdtempSync(join(scratch, "audit-"));
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

const exposure: ExposureRecord = {
  cellId: "cell-15", item: "src/types.ts", classification: "TECHNICAL", reason: "Required contract",
  policyRule: "allow-technical", source: "repo/src/types.ts", at: "2026-09-14T10:00:00.000Z",
};
const redaction: RedactionRecord = {
  cellId: "cell-15", item: "fact:0", kind: "secret", detail: "Removed credential", at: "2026-09-14T10:00:01.000Z",
};

describe("AuditLog", () => {
  it("creates missing directories and appends valid JSON across instances", () => {
    const nested = join(directory, "logs", "nested");
    const first = new AuditLog(nested);
    expect(existsSync(nested)).toBe(true);
    first.appendExposure(exposure);
    first.appendRedaction(redaction);
    const second = new AuditLog(nested);
    second.appendExposure({ ...exposure, item: "fact:1" });
    second.appendRedaction({ ...redaction, kind: "identity", detail: "Aliased identity" });
    for (const [file, expected] of [
      ["exposure.jsonl", [exposure, { ...exposure, item: "fact:1" }]],
      ["redactions.jsonl", [redaction, { ...redaction, kind: "identity", detail: "Aliased identity" }]],
    ] as const) {
      const content = readFileSync(join(nested, file), "utf8");
      expect(content.endsWith("\n")).toBe(true);
      const records = content.trimEnd().split("\n").map((line) => JSON.parse(line) as { at: string });
      expect(records).toEqual(expected);
      for (const record of records) expect(new Date(record.at).toISOString()).toBe(record.at);
    }
  });

  it("escapes embedded newlines so a record remains a single JSONL line", () => {
    const log = new AuditLog(directory);
    const record = { ...redaction, detail: 'Removed\nvalue with "quotes" and \\slashes\r\n👋' };
    log.appendRedaction(record);
    const content = readFileSync(join(directory, "redactions.jsonl"), "utf8");
    expect(content.split("\n")).toHaveLength(2);
    expect(JSON.parse(content)).toEqual(record);
  });

  it("does not serialize undeclared fields attached at runtime", () => {
    const log = new AuditLog(directory);
    log.appendExposure({ ...exposure, secret: "private credential" } as ExposureRecord);
    log.appendRedaction({ ...redaction, original: "private identity" } as RedactionRecord);
    expect(readFileSync(join(directory, "exposure.jsonl"), "utf8")).not.toContain("private credential");
    expect(readFileSync(join(directory, "redactions.jsonl"), "utf8")).not.toContain("private identity");
  });

  it.each(["yesterday", "2026-09-14", "2026-09-14T10:00:00", "2026-99-14T10:00:00Z"])("rejects invalid timestamps before appending: %s", (at) => {
    const log = new AuditLog(directory);
    expect(() => log.appendExposure({ ...exposure, at })).toThrow(TypeError);
    expect(() => log.appendRedaction({ ...redaction, at })).toThrow(TypeError);
    expect(existsSync(join(directory, "exposure.jsonl"))).toBe(false);
    expect(existsSync(join(directory, "redactions.jsonl"))).toBe(false);
  });

  it("accepts ISO timestamps with timezone offsets", () => {
    const log = new AuditLog(directory);
    log.appendExposure({ ...exposure, at: "2026-09-14T13:00:00+03:00" });
    expect(JSON.parse(readFileSync(join(directory, "exposure.jsonl"), "utf8")).at).toBe("2026-09-14T13:00:00+03:00");
  });

  it("propagates filesystem errors", () => {
    const log = new AuditLog(directory);
    rmSync(directory, { recursive: true });
    expect(() => log.appendExposure(exposure)).toThrow();
  });
});
