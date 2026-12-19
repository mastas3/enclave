import { appendFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Classification } from "./types.js";

export interface ExposureRecord {
  cellId: string;
  item: string;
  classification: Classification;
  reason: string;
  policyRule: string;
  source: string;
  at: string;
}

export interface RedactionRecord {
  cellId: string;
  item: string;
  kind: "secret" | "identity" | "classification";
  detail: string;
  at: string;
}

function validateTimestamp(at: string): void {
  // Accept UTC or explicit offsets, with optional millisecond precision.
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(at) || !Number.isFinite(Date.parse(at))) {
    throw new TypeError("Audit timestamps must be ISO 8601 date-times with a timezone");
  }
}

export class AuditLog {
  private readonly dir: string;

  constructor(dir: string) {
    this.dir = resolve(dir);
    mkdirSync(this.dir, { recursive: true });
  }

  appendExposure(rec: ExposureRecord): void {
    validateTimestamp(rec.at);
    appendFileSync(join(this.dir, "exposure.jsonl"), JSON.stringify({
      cellId: rec.cellId, item: rec.item, classification: rec.classification,
      reason: rec.reason, policyRule: rec.policyRule, source: rec.source, at: rec.at,
    }) + "\n", { encoding: "utf8", mode: 0o600 });
  }

  appendRedaction(rec: RedactionRecord): void {
    validateTimestamp(rec.at);
    appendFileSync(join(this.dir, "redactions.jsonl"), JSON.stringify({
      cellId: rec.cellId, item: rec.item, kind: rec.kind, detail: rec.detail, at: rec.at,
    }) + "\n", { encoding: "utf8", mode: 0o600 });
  }
}
