import { describe, expect, it } from "vitest";
import {
  LADDER,
  describeStep,
  initialStep,
  isTerminal,
  nextStep,
  ordinal,
  stepAt,
} from "../src/policy.js";
import type { EscalationStep } from "../src/types.js";

const EXPECTED: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [2, 0],
  [3, 0],
  [4, 0],
  [5, 0],
  [3, 1],
  [4, 1],
  [5, 1],
  [6, 2],
];

describe("LADDER", () => {
  it("has the fixed rung sequence", () => {
    expect(LADDER.map((step) => [step.level, step.tier])).toEqual(EXPECTED);
  });

  it("is frozen", () => {
    expect(Object.isFrozen(LADDER)).toBe(true);
    for (const step of LADDER) expect(Object.isFrozen(step)).toBe(true);
  });
});

describe("initialStep", () => {
  it("starts at the first rung", () => {
    expect(initialStep()).toEqual({ level: 1, tier: 0 });
    expect(initialStep()).toBe(LADDER[0]);
  });
});

describe("nextStep", () => {
  it("walks every refusal rung to terminal null", () => {
    const visited: string[] = [];
    let current: EscalationStep | null = initialStep();
    while (current !== null) {
      visited.push(`${current.level}/${current.tier}`);
      current = nextStep(current, "refused");
    }
    expect(visited).toEqual(EXPECTED.map(([level, tier]) => `${level}/${tier}`));
  });

  it("walks blocked exactly like refused", () => {
    let current: EscalationStep | null = initialStep();
    const visited: string[] = [];
    while (current !== null) {
      visited.push(`${current.level}/${current.tier}`);
      current = nextStep(current, "blocked");
    }
    expect(visited).toEqual(EXPECTED.map(([level, tier]) => `${level}/${tier}`));
  });

  it("stays on the same rung for partial until the last one", () => {
    for (const step of LADDER.slice(0, -1)) {
      expect(nextStep(step, "partial")).toBe(step);
    }
  });

  it("stays exactly on the last rung for partial then ends", () => {
    const last = LADDER.at(-1)!;
    expect(nextStep(last, "partial")).toBeNull();
    expect(nextStep(last, "refused")).toBeNull();
    expect(nextStep(last, "blocked")).toBeNull();
  });

  it("returns null on passed from anywhere", () => {
    for (const step of LADDER) expect(nextStep(step, "passed")).toBeNull();
  });

  it("returns the following rung object for a refusal", () => {
    expect(nextStep(initialStep(), "refused")).toBe(LADDER[1]);
  });

  it("throws RangeError for a foreign step", () => {
    expect(() => nextStep({ level: 2, tier: 5 as never }, "refused")).toThrow(RangeError);
  });
});

describe("isTerminal", () => {
  it("is true only for the final rung", () => {
    expect(isTerminal(LADDER.at(-1)!)).toBe(true);
    for (const step of LADDER.slice(0, -1)) expect(isTerminal(step)).toBe(false);
  });

  it("throws RangeError for a foreign step", () => {
    expect(() => isTerminal({ level: 1, tier: 1 })).toThrow(RangeError);
  });
});

describe("ordinal", () => {
  it("is 1-based", () => {
    expect(ordinal(initialStep())).toBe(1);
    expect(ordinal(LADDER.at(-1)!)).toBe(LADDER.length);
    expect(ordinal(LADDER[5]!)).toBe(6);
  });

  it("throws RangeError for a foreign step", () => {
    expect(() => ordinal({ level: 1, tier: 1 })).toThrow(RangeError);
  });
});

describe("describeStep", () => {
  it("names level and tier", () => {
    expect(describeStep({ level: 3, tier: 1 })).toBe("level 3 / tier 1 (abliterated)");
    expect(describeStep(initialStep())).toBe("level 1 / tier 0 (guarded)");
    expect(describeStep(LADDER.at(-1)!)).toBe("level 6 / tier 2 (local)");
  });
});

describe("stepAt", () => {
  it("returns rungs by index and undefined out of range", () => {
    expect(stepAt(0)).toBe(LADDER[0]);
    expect(stepAt(LADDER.length - 1)).toBe(LADDER.at(-1));
    expect(stepAt(-1)).toBeUndefined();
    expect(stepAt(LADDER.length)).toBeUndefined();
  });
});
