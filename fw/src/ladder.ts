import { renderTaskMd } from "./draft.js";
import type { CellSpec } from "./types.js";

export type AbstractionLevel = 1 | 2 | 3 | 4 | 5 | 6;

export interface LadderOptions {
  notes?: string | undefined;
  banned?: string[] | undefined;
}

export interface LadderStep {
  level: AbstractionLevel;
  spec: CellSpec;
  taskMd: string;
  applied: string[];
}

export class LadderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LadderError";
  }
}

const GENERIC_OBJECTIVE = "Implement the described component.";
const CONTRACT_INTERFACE = "contract.json";
const MACHINE_TASK = `Satisfy the machine contract in \`context/interfaces/${CONTRACT_INTERFACE}\`.`;
const ATOM_TASK = `${MACHINE_TASK} Extend the existing implementation in place; keep its public shape.`;

const RESULT_CONTRACT = `## Result contract

When finished, write \`output/result.json\` with exactly:
{"status":"passed"|"refused"|"blocked"|"partial","reason":"short reason"}
Use "passed" only if the acceptance criteria are actually met.`;

function assertLevel(level: number): asserts level is AbstractionLevel {
  if (!Number.isInteger(level) || level < 1 || level > 6) {
    throw new LadderError(`invalid abstraction level: ${String(level)}`);
  }
}

function isContractCell(spec: CellSpec): boolean {
  return spec.task.unit !== undefined && spec.task.promptTemplate !== undefined;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function termPattern(term: string): RegExp {
  const left = /^\w/.test(term) ? "(?<!\\w)" : "";
  const right = /\w$/.test(term) ? "(?!\\w)" : "";
  return new RegExp(`${left}${escapeRegExp(term)}${right}`, "g");
}

function noteTerms(notes: string | undefined): string[] {
  if (!notes) return [];
  return [...notes.matchAll(/(?<!\w)[A-Z][A-Za-z0-9]*(?!\w)/g)].map((match) => match[0]);
}

function ladderTerms(opts: LadderOptions | undefined): string[] {
  const terms = new Set<string>();
  for (const term of opts?.banned ?? []) {
    const trimmed = term.trim();
    if (trimmed.length > 0) terms.add(trimmed);
  }
  for (const term of noteTerms(opts?.notes)) terms.add(term);
  return [...terms].sort((a, b) => b.length - a.length || a.localeCompare(b));
}

function neutralize(value: string, terms: string[]): { value: string; changed: boolean } {
  let next = value;
  for (const term of terms) next = next.replace(termPattern(term), "item");
  return { value: next, changed: next !== value };
}

function applyLevelSpec(
  spec: CellSpec,
  level: AbstractionLevel,
  opts: LadderOptions | undefined,
): { spec: CellSpec; applied: string[] } {
  const next = structuredClone(spec);
  if (isContractCell(next)) return { spec: next, applied: ["contract cell unchanged"] };
  if (level === 1) return { spec: next, applied: [] };
  if (level === 2) {
    const terms = ladderTerms(opts);
    const applied: string[] = [];
    if (next.task.objective !== undefined) {
      const result = neutralize(next.task.objective, terms);
      if (result.changed) {
        next.task.objective = result.value;
        applied.push("objective neutralized");
      }
    }
    let criteriaChanged = false;
    next.task.acceptanceCriteria = next.task.acceptanceCriteria.map((criterion) => {
      const result = neutralize(criterion, terms);
      if (result.changed) criteriaChanged = true;
      return result.value;
    });
    if (criteriaChanged) applied.push("criteria neutralized");
    return { spec: next, applied };
  }
  if (level === 3) {
    next.task.objective = GENERIC_OBJECTIVE;
    return { spec: next, applied: ["objective generalized"] };
  }
  if (level === 4) {
    delete next.task.objective;
    return { spec: next, applied: ["objective removed"] };
  }
  delete next.task.objective;
  const acceptance = next.task.acceptanceCriteria;
  next.task.acceptanceCriteria = [];
  const interfaces = (next.context.interfaces ?? []).filter((entry) => entry.name !== CONTRACT_INTERFACE);
  interfaces.push({
    kind: "interface",
    name: CONTRACT_INTERFACE,
    content: JSON.stringify({ acceptance }),
    classification: "PUBLIC",
  });
  next.context.interfaces = interfaces;
  return { spec: next, applied: ["objective removed", "criteria moved to contract.json"] };
}

function singleTrailingNewline(value: string): string {
  return `${value.replace(/\n+$/, "")}\n`;
}

function renderContractMd(spec: CellSpec): string {
  const criteria = spec.task.acceptanceCriteria.map(
    (criterion) => `- [ ] ${criterion.trim().replace(/\r?\n/g, "\n  ")}`,
  );
  if (criteria.length === 0) return `# Contract\n\n${RESULT_CONTRACT}\n`;
  return `# Contract\n\n${criteria.join("\n")}\n\n${RESULT_CONTRACT}\n`;
}

function renderForLevel(spec: CellSpec, level: AbstractionLevel): string {
  if (isContractCell(spec)) return singleTrailingNewline(renderTaskMd(spec));
  if (level <= 3) return singleTrailingNewline(renderTaskMd(spec));
  if (level === 4) return renderContractMd(spec);
  if (level === 5) return `# Task\n\n${MACHINE_TASK}\n\n${RESULT_CONTRACT}\n`;
  return `# Task\n\n${ATOM_TASK}\n\n${RESULT_CONTRACT}\n`;
}

export function applyLevel(
  spec: CellSpec,
  level: AbstractionLevel,
  opts?: LadderOptions,
): LadderStep {
  assertLevel(level);
  const result = applyLevelSpec(spec, level, opts);
  return {
    level,
    spec: result.spec,
    taskMd: renderForLevel(result.spec, level),
    applied: result.applied,
  };
}

export function renderLevelTaskMd(spec: CellSpec, level: AbstractionLevel): string {
  assertLevel(level);
  return renderForLevel(applyLevelSpec(spec, level, undefined).spec, level);
}

export function ladderFor(
  spec: CellSpec,
  opts?: LadderOptions,
  maxLevel: AbstractionLevel = 6,
): LadderStep[] {
  assertLevel(maxLevel);
  const steps: LadderStep[] = [];
  for (let level = 1; level <= maxLevel; level += 1) {
    steps.push(applyLevel(spec, level as AbstractionLevel, opts));
  }
  return steps;
}
