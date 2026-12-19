import type { EscalationStep, ModelTier, VerdictStatus } from "./types.js";

function step(level: EscalationStep["level"], tier: ModelTier): EscalationStep {
  return Object.freeze({ level, tier });
}

export const LADDER: readonly EscalationStep[] = Object.freeze([
  step(1, 0),
  step(2, 0),
  step(3, 0),
  step(4, 0),
  step(5, 0),
  step(3, 1),
  step(4, 1),
  step(5, 1),
  step(6, 2),
]);

const TIER_LABELS: Record<ModelTier, string> = {
  0: "guarded",
  1: "abliterated",
  2: "local",
};

function indexOf(stepValue: EscalationStep): number {
  const index = LADDER.findIndex(
    (entry) => entry.level === stepValue.level && entry.tier === stepValue.tier,
  );
  if (index === -1) {
    throw new RangeError(`step not in ladder: ${String(stepValue.level)}/${String(stepValue.tier)}`);
  }
  return index;
}

export function initialStep(): EscalationStep {
  return LADDER[0]!;
}

export function nextStep(current: EscalationStep, status: VerdictStatus): EscalationStep | null {
  const index = indexOf(current);
  if (status === "passed") return null;
  if (status === "partial") {
    return index === LADDER.length - 1 ? null : current;
  }
  return index === LADDER.length - 1 ? null : LADDER[index + 1]!;
}

export function isTerminal(stepValue: EscalationStep): boolean {
  return indexOf(stepValue) === LADDER.length - 1;
}

export function ordinal(stepValue: EscalationStep): number {
  return indexOf(stepValue) + 1;
}

export function describeStep(stepValue: EscalationStep): string {
  return `level ${stepValue.level} / tier ${stepValue.tier} (${TIER_LABELS[stepValue.tier]})`;
}

export function stepAt(index: number): EscalationStep | undefined {
  return LADDER[index];
}
