import type { Classification } from "./types.js";
import type { AuditLog, RedactionRecord } from "./audit.js";

export const SENSITIVITY_ORDER: Classification[] = [
  "PUBLIC", "TECHNICAL", "PROJECT_INTERNAL", "BUSINESS_SENSITIVE",
  "PERSONAL_DATA", "IDENTITY", "SECRET", "CREDENTIAL", "MISSION_SECRET",
];

export function isMoreSensitive(a: Classification, b: Classification): boolean {
  return SENSITIVITY_ORDER.indexOf(a) > SENSITIVITY_ORDER.indexOf(b);
}

function mostSensitiveOf(classifications: Classification[]): Classification {
  let maxIdx = -1;
  let result: Classification = "PUBLIC";
  for (const c of classifications) {
    const idx = SENSITIVITY_ORDER.indexOf(c);
    if (idx > maxIdx) { maxIdx = idx; result = c; }
  }
  return result;
}

export interface ProvenanceSource {
  item: string;
  classification: Classification;
}

export interface TransformationRecord {
  op: string;
  at: string;
  note?: string;
}

export interface Provenance {
  sources: ProvenanceSource[];
  classification: Classification;
  transformations: TransformationRecord[];
  declassified?: Array<{
    from: Classification;
    to: Classification;
    reason: string;
    approvedBy: string;
    at: string;
  }>;
}

export interface DeclassifyInput {
  provenance: Provenance;
  to: Classification;
  reason: string;
  approvedBy: string;
}

export function initialProvenance(sources: ProvenanceSource[]): Provenance {
  return {
    sources: [...sources],
    classification: sources.length === 0
      ? "PUBLIC"
      : mostSensitiveOf(sources.map(s => s.classification)),
    transformations: [],
  };
}

export function combineProvenance(parts: Provenance[]): Provenance {
  const allSources: ProvenanceSource[] = [];
  const allTransformations: TransformationRecord[] = [];
  const allDeclassified: NonNullable<Provenance["declassified"]> = [];
  for (const p of parts) {
    allSources.push(...p.sources);
    allTransformations.push(...p.transformations);
    if (p.declassified) allDeclassified.push(...p.declassified);
  }
  const result: Provenance = {
    sources: allSources,
    classification: mostSensitiveOf(parts.map(p => p.classification)),
    transformations: allTransformations,
  };
  if (allDeclassified.length > 0) result.declassified = allDeclassified;
  return result;
}

export function transformProvenance(p: Provenance, t: TransformationRecord): Provenance {
  const newTransformations = [...p.transformations, t];
  const sourceClassifications = p.sources.map(s => s.classification);
  const mostSensitiveSource = sourceClassifications.length > 0
    ? mostSensitiveOf(sourceClassifications)
    : "PUBLIC";
  const effective = isMoreSensitive(p.classification, mostSensitiveSource)
    ? p.classification
    : mostSensitiveSource;
  const result: Provenance = {
    sources: [...p.sources],
    classification: effective,
    transformations: newTransformations,
    ...(p.declassified ? { declassified: [...p.declassified] } : {}),
  };
  return result;
}

export function declassify(input: DeclassifyInput, auditLog?: AuditLog): Provenance {
  const { provenance, to, reason, approvedBy } = input;
  if (reason.trim() === "") throw new Error("reason must be non-empty");
  if (approvedBy.trim() === "") throw new Error("approvedBy must be non-empty");
  if (!isMoreSensitive(provenance.classification, to)) {
    throw new Error("to must be less sensitive than current classification");
  }
  const at = new Date().toISOString();
  const entry = { from: provenance.classification, to, reason: reason.trim(), approvedBy, at };
  const result: Provenance = {
    sources: [...provenance.sources],
    classification: to,
    transformations: [...provenance.transformations],
    declassified: [...(provenance.declassified ?? []), entry],
  };
  if (auditLog) {
    const redaction: RedactionRecord = {
      cellId: "",
      item: to,
      kind: "classification",
      detail: `from ${provenance.classification} to ${to}: ${reason.trim()} (${approvedBy})`,
      at,
    };
    auditLog.appendRedaction(redaction);
  }
  return result;
}

export function effectiveClassification(p: Provenance): Classification {
  return p.classification;
}