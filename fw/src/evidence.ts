import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

export type RiskTag = "public" | "tos-gray" | "licensed" | "leaked" | "personal-data";

export const RISK_TAGS: readonly RiskTag[] = ["public", "tos-gray", "licensed", "leaked", "personal-data"];

export interface EvidenceRecord {
  missionId: string;
  source: string;
  fetchedAt: string;
  termsUrl?: string;
  license?: string;
  risk: RiskTag;
  sha256?: string;
  note?: string;
}

export class EvidenceError extends Error {}

function validateTimestamp(at: string): void {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(at) || !Number.isFinite(Date.parse(at))) {
    throw new EvidenceError("Evidence timestamps must be ISO 8601 date-times with a timezone");
  }
}

function isRiskTag(value: string): value is RiskTag {
  return (RISK_TAGS as readonly string[]).includes(value);
}

export function validateEvidence(rec: EvidenceRecord): void {
  if (rec.missionId.trim() === "") throw new EvidenceError("missionId must be non-empty");
  if (rec.source.trim() === "") throw new EvidenceError("source must be non-empty");
  validateTimestamp(rec.fetchedAt);
  if (!isRiskTag(rec.risk)) throw new EvidenceError(`risk must be one of: ${RISK_TAGS.join(", ")}`);
}

function serialize(rec: EvidenceRecord): string {
  const out: Record<string, string> = {
    missionId: rec.missionId,
    source: rec.source,
    fetchedAt: rec.fetchedAt,
    risk: rec.risk,
  };
  if (rec.termsUrl !== undefined) out.termsUrl = rec.termsUrl;
  if (rec.license !== undefined) out.license = rec.license;
  if (rec.sha256 !== undefined) out.sha256 = rec.sha256;
  if (rec.note !== undefined) out.note = rec.note;
  return JSON.stringify(out);
}

export function appendEvidence(dir: string, rec: EvidenceRecord): string {
  validateEvidence(rec);
  const resolved = resolve(dir);
  mkdirSync(resolved, { recursive: true });
  const file = join(resolved, "evidence.jsonl");
  appendFileSync(file, serialize(rec) + "\n", { encoding: "utf8", mode: 0o600 });
  return file;
}

const OPTIONAL_FIELDS = ["termsUrl", "license", "sha256", "note"] as const;

function parseLine(line: string, lineNumber: number): EvidenceRecord {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    throw new EvidenceError(`Malformed evidence line ${lineNumber}: ${line}`);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new EvidenceError(`Evidence line ${lineNumber}: expected a JSON object`);
  }
  const record = parsed as Record<string, unknown>;
  for (const field of ["missionId", "source", "fetchedAt", "risk"] as const) {
    if (typeof record[field] !== "string") {
      throw new EvidenceError(`Evidence line ${lineNumber}: ${field} must be a string`);
    }
  }
  for (const field of OPTIONAL_FIELDS) {
    const value = record[field];
    if (value !== undefined && typeof value !== "string") {
      throw new EvidenceError(`Evidence line ${lineNumber}: ${field} must be a string`);
    }
  }
  const rec = parsed as EvidenceRecord;
  validateEvidence(rec);
  return rec;
}

export function readEvidence(file: string): EvidenceRecord[] {
  if (!existsSync(file)) return [];
  const records: EvidenceRecord[] = [];
  const lines = readFileSync(file, "utf8").split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    if (line.trim() === "") continue;
    records.push(parseLine(line, index + 1));
  }
  return records;
}

export function summarizeEvidence(recs: EvidenceRecord[]): { total: number; byRisk: Record<RiskTag, number>; sources: string[] } {
  const byRisk: Record<RiskTag, number> = {
    "public": 0,
    "tos-gray": 0,
    "licensed": 0,
    "leaked": 0,
    "personal-data": 0,
  };
  const sources = new Set<string>();
  for (const rec of recs) {
    byRisk[rec.risk] += 1;
    sources.add(rec.source);
  }
  return { total: recs.length, byRisk, sources: [...sources].sort() };
}
