import { validateRelativePath } from "./safety.js";
import type {
  Classification, Clearance, CellSpec,
  AllowedFile, ContextFact, InterfaceDefinition,
} from "./types.js";

const CLEARANCE_ORDER: Clearance[] = [
  "LEVEL_0", "LEVEL_1", "LEVEL_2", "LEVEL_3", "LEVEL_4", "LEVEL_5",
];

function clearanceIsMoreSensitive(a: Clearance, b: Clearance): boolean {
  return CLEARANCE_ORDER.indexOf(a) > CLEARANCE_ORDER.indexOf(b);
}

function isDefaultExcluded(path: string): boolean {
  const filename = path.split("/").pop()!;
  if (path === ".git" || path.startsWith(".git/")) return true;
  if (filename === "package-lock.json") return true;
  if (filename.startsWith("README")) return true;
  if (filename.endsWith(".md")) return true;
  if (filename.startsWith(".env")) return true;
  if (filename.endsWith(".sqlite")) return true;
  if (/^tsconfig.*\.json$/.test(filename)) return true;
  return false;
}

export interface ContextBudget {
  maxFiles: number;
  maxBytes: number;
  maxFacts: number;
  allowedClassifications: Classification[];
  maximumClearance: Clearance;
}

export interface CandidateFile {
  path: string;
  classification: Classification;
  reason: string;
  required: boolean;
  originBytes?: number;
  origin?: string;
}

export interface ContextDecision {
  item: string;
  included: boolean;
  reason: string;
  classification: Classification;
  requiredBy?: string[];
}

export interface CompileInput {
  taskId: string;
  objective: string;
  acceptanceCriteria: Array<{ id: string; text: string }>;
  candidates: CandidateFile[];
  facts: Array<{ value: string; classification: Classification; required: boolean }>;
  interfaces?: Array<{ name: string; content: string; classification: Classification }>;
  budget: ContextBudget;
  clearance: Clearance;
  missionId: string;
  createdAt?: string | undefined;
}

export interface CompiledCell {
  spec: CellSpec;
  explanation: ContextDecision[];
  exposureEstimate: { files: number; facts: number; interfaces: number; bytes: number };
}

export interface CompilationErrorDetails {
  missing: string[];
  violations: Array<{ item: string; why: string }>;
  suggestedOptions: ["abstract required interfaces", "create intermediary task", "raise clearance explicitly"];
}

export class CompilationError extends Error {
  details: CompilationErrorDetails;

  constructor(message: string, details: CompilationErrorDetails) {
    super(message);
    this.name = "CompilationError";
    this.details = details;
  }
}

export function compileCell(input: CompileInput): CompiledCell {
  const decisions: ContextDecision[] = [];
  const violations: Array<{ item: string; why: string }> = [];
  const missing: string[] = [];

  const includedCandidates: Array<CandidateFile & { normalized: string }> = [];
  for (const c of input.candidates) {
    const validation = validateRelativePath(c.path);
    if (!validation.ok) {
      decisions.push({ item: c.path, included: false, reason: "invalid path", classification: c.classification });
      continue;
    }
    const normalized = validation.normalized;

    if (!input.budget.allowedClassifications.includes(c.classification)) {
      if (c.required) {
        decisions.push({ item: normalized, included: false, reason: `classification ${c.classification} not allowed by budget`, classification: c.classification });
        missing.push(normalized);
        violations.push({ item: normalized, why: `classification ${c.classification} not allowed by budget but required` });
        continue;
      }
      decisions.push({ item: normalized, included: false, reason: `classification ${c.classification} not allowed by budget`, classification: c.classification });
      continue;
    }

    if (!c.required && isDefaultExcluded(normalized)) {
      decisions.push({ item: normalized, included: false, reason: "non-essential", classification: c.classification });
      continue;
    }

    includedCandidates.push({ ...c, normalized });
    decisions.push({ item: normalized, included: true, reason: c.reason, classification: c.classification });
  }

  const includedFacts: CompileInput["facts"][number][] = [];
  for (const f of input.facts) {
    if (!input.budget.allowedClassifications.includes(f.classification)) {
      if (f.required) {
        decisions.push({ item: f.value, included: false, reason: `classification ${f.classification} not allowed by budget`, classification: f.classification });
        missing.push(f.value);
        violations.push({ item: f.value, why: `classification ${f.classification} not allowed by budget but required` });
        continue;
      }
      decisions.push({ item: f.value, included: false, reason: `classification ${f.classification} not allowed by budget`, classification: f.classification });
      continue;
    }
    includedFacts.push(f);
    decisions.push({ item: f.value, included: true, reason: "fact", classification: f.classification });
  }

  const includedInterfaces: NonNullable<CompileInput["interfaces"]>[number][] = [];
  for (const iface of (input.interfaces ?? [])) {
    if (!input.budget.allowedClassifications.includes(iface.classification)) {
      decisions.push({ item: iface.name, included: false, reason: `classification ${iface.classification} not allowed by budget`, classification: iface.classification });
      continue;
    }
    includedInterfaces.push(iface);
    decisions.push({ item: iface.name, included: true, reason: "interface definition", classification: iface.classification });
  }

  const requiredFileCount = includedCandidates.filter(c => c.required).length;
  const requiredFactCount = includedFacts.filter(f => f.required).length;

  if (requiredFileCount > input.budget.maxFiles) {
    violations.push({ item: "budget", why: `required files (${requiredFileCount}) exceed maxFiles (${input.budget.maxFiles})` });
  }
  if (requiredFactCount > input.budget.maxFacts) {
    violations.push({ item: "budget", why: `required facts (${requiredFactCount}) exceed maxFacts (${input.budget.maxFacts})` });
  }

  const includedByteSum = includedCandidates
    .filter(c => c.originBytes !== undefined)
    .reduce((sum, c) => sum + c.originBytes!, 0);

  if (includedByteSum > input.budget.maxBytes) {
    violations.push({ item: "budget", why: `included files bytes (${includedByteSum}) exceed maxBytes (${input.budget.maxBytes})` });
  }

  if (clearanceIsMoreSensitive(input.clearance, input.budget.maximumClearance)) {
    violations.push({ item: "clearance", why: `clearance ${input.clearance} exceeds maximum clearance ${input.budget.maximumClearance}` });
  }

  if (violations.length > 0 || missing.length > 0) {
    const msg = violations.length > 0
      ? `CELL_COMPILATION_FAILED: ${violations.map(v => v.why).join("; ")}`
      : "CELL_COMPILATION_FAILED";
    throw new CompilationError(msg, {
      missing,
      violations,
      suggestedOptions: [
        "abstract required interfaces",
        "create intermediary task",
        "raise clearance explicitly",
      ],
    });
  }

  const spec: CellSpec = {
    id: input.taskId,
    task: {
      objective: input.objective,
      acceptanceCriteria: input.acceptanceCriteria.map(ac => `${ac.id}: ${ac.text}`),
    },
    context: {
      files: includedCandidates.map(c => {
        const f: AllowedFile = { kind: "file", path: c.normalized, classification: c.classification };
        if (c.origin !== undefined) f.source = c.origin;
        if (c.reason !== undefined) f.reason = c.reason;
        return f;
      }),
      facts: includedFacts.map(f => {
        const fact: ContextFact = { kind: "fact", value: f.value, classification: f.classification };
        return fact;
      }),
    },
    policy: {
      clearance: input.clearance,
      network: "none",
      shell: "restricted",
      git: "none",
      filesystem: "cell-only",
    },
    provenance: {
      missionId: input.missionId,
      createdAt: input.createdAt ?? new Date().toISOString(),
    },
  };

  if (includedInterfaces.length > 0) {
    spec.context.interfaces = includedInterfaces.map(i => {
      const def: InterfaceDefinition = {
        kind: "interface", name: i.name, content: i.content, classification: i.classification,
      };
      return def;
    });
  }

  decisions.push({
    item: "mission description",
    included: false,
    reason: "mission knowledge stays with the orchestrator",
    classification: "PUBLIC",
  });

  const exposureBytes = includedCandidates
    .filter(c => c.originBytes !== undefined)
    .reduce((sum, c) => sum + c.originBytes!, 0);

  return {
    spec,
    explanation: decisions,
    exposureEstimate: {
      files: spec.context.files.length,
      facts: spec.context.facts.length,
      interfaces: spec.context.interfaces?.length ?? 0,
      bytes: exposureBytes,
    },
  };
}