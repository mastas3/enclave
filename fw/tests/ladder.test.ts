import { describe, expect, it } from "vitest";
import { applyLevel, ladderFor, renderLevelTaskMd, renderTaskMd } from "../src/index.js";
import type { CellSpec } from "../src/index.js";
import { spec } from "./fixtures.js";

const RESULT = `## Result contract

When finished, write \`output/result.json\` with exactly:
{"status":"passed"|"refused"|"blocked"|"partial","reason":"short reason"}
Use "passed" only if the acceptance criteria are actually met.
`;

function contractSpec(): CellSpec {
  const input = spec();
  input.task = {
    objective: "Implement Acme Bank.",
    acceptanceCriteria: ["Acme Bank builds"],
    unit: { kind: "test", file: "test/a.test.ts", target: "src/a.ts" },
    promptTemplate: "pass-tests",
  };
  return input;
}

describe("applyLevel", () => {
  it("deep-clones the spec and never mutates the input", () => {
    const input = spec();
    const snapshot = structuredClone(input);
    const step = applyLevel(input, 5);
    expect(input).toEqual(snapshot);
    expect(step.spec).not.toBe(input);
    expect(step.spec.task).not.toBe(input.task);
    expect(step.spec.context).not.toBe(input.context);
    expect(step.spec.policy).not.toBe(input.policy);
    expect(step.spec.provenance).not.toBe(input.provenance);
  });

  it("neutralizes only whole-word banned terms, case-sensitively", () => {
    const input = spec();
    input.task.objective = "cat category Cat";
    input.task.acceptanceCriteria = ["cat passes", "Cat passes", "category stays"];
    const step = applyLevel(input, 2, { banned: ["cat"] });
    expect(step.spec.task.objective).toBe("item category Cat");
    expect(step.spec.task.acceptanceCriteria).toEqual(["item passes", "Cat passes", "category stays"]);
    expect(step.applied).toEqual(["objective neutralized", "criteria neutralized"]);
  });

  it("neutralizes capitalized note terms", () => {
    const input = spec();
    input.task.objective = "Implement Acme Bank for Globex.";
    input.task.acceptanceCriteria = ["Acme Bank builds", "Banking stays"];
    const step = applyLevel(input, 2, { notes: "Acme Bank is the client. Globex owns it." });
    expect(step.spec.task.objective).toBe("Implement item item for item.");
    expect(step.spec.task.acceptanceCriteria).toEqual(["item item builds", "Banking stays"]);
  });

  it("reports no applied steps when no terms hit", () => {
    const step = applyLevel(spec(), 2, { notes: "Nothing here", banned: ["missing"] });
    expect(step.applied).toEqual([]);
    expect(step.taskMd).toBe(renderTaskMd(spec()));
  });

  it("replaces the objective with the generic sentence at level 3", () => {
    const step = applyLevel(spec(), 3);
    expect(step.spec.task.objective).toBe("Implement the described component.");
    expect(step.spec.task.acceptanceCriteria).toEqual(["Build passes", "Tests pass"]);
    expect(step.taskMd).toBe(
      "# Task\n\nImplement the described component.\n\n## Acceptance criteria\n\n- [ ] Build passes\n- [ ] Tests pass\n\n## Result contract\n\nWhen finished, write `output/result.json` with exactly:\n{\"status\":\"passed\"|\"refused\"|\"blocked\"|\"partial\",\"reason\":\"short reason\"}\nUse \"passed\" only if the acceptance criteria are actually met. Otherwise use \"refused\", \"blocked\" (missing info/deps) or \"partial\" (incomplete).\n",
    );
    expect(renderLevelTaskMd(spec(), 3)).toBe(step.taskMd);
  });

  it("removes the objective and renders criteria as the task at level 4", () => {
    const step = applyLevel(spec(), 4);
    expect(step.spec.task.objective).toBeUndefined();
    expect(step.spec.task.acceptanceCriteria).toEqual(["Build passes", "Tests pass"]);
    expect(step.spec.context.interfaces).toBeUndefined();
    expect(step.taskMd).toBe("# Contract\n\n- [ ] Build passes\n- [ ] Tests pass\n\n" + RESULT);
    expect(step.applied).toEqual(["objective removed"]);
    expect(renderLevelTaskMd(spec(), 4)).toBe(step.taskMd);
  });

  it("moves criteria into a strict JSON contract interface at level 5", () => {
    const step = applyLevel(spec(), 5);
    expect(step.spec.task.objective).toBeUndefined();
    expect(step.spec.task.acceptanceCriteria).toEqual([]);
    const contract = step.spec.context.interfaces?.find((entry) => entry.name === "contract.json");
    expect(contract).toBeDefined();
    expect(JSON.parse(contract!.content)).toEqual({ acceptance: ["Build passes", "Tests pass"] });
    expect(step.taskMd).toBe(
      "# Task\n\nSatisfy the machine contract in `context/interfaces/contract.json`.\n\n" + RESULT,
    );
    expect(step.applied).toEqual(["objective removed", "criteria moved to contract.json"]);
    expect(renderLevelTaskMd(spec(), 5)).toBe(step.taskMd);
  });

  it("keeps the contract cell unchanged at every level", () => {
    const input = contractSpec();
    const snapshot = structuredClone(input);
    for (const level of [1, 2, 3, 4, 5, 6] as const) {
      const step = applyLevel(input, level, { notes: "Acme Bank", banned: ["Acme"] });
      expect(step.spec).toEqual(snapshot);
      expect(step.taskMd).toBe(renderTaskMd(input));
      expect(step.applied).toEqual(["contract cell unchanged"]);
      expect(renderLevelTaskMd(input, level)).toBe(renderTaskMd(input));
    }
  });
});

describe("ladderFor", () => {
  it("returns levels 1 through 6 in order by default", () => {
    const steps = ladderFor(spec(), { banned: ["example"] });
    expect(steps.map((step) => step.level)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("honours an explicit maximum level", () => {
    expect(ladderFor(spec(), undefined, 3).map((step) => step.level)).toEqual([1, 2, 3]);
    expect(ladderFor(spec(), undefined, 1)).toHaveLength(1);
  });
});

describe("atom level 6", () => {
  it("renders an in-place atom instruction with the result contract", () => {
    const step = applyLevel(spec(), 6);
    expect(step.taskMd).toContain("Extend the existing implementation in place");
    expect(step.taskMd).toContain("output/result.json");
    expect(step.spec.task.acceptanceCriteria).toEqual([]);
  });
});
