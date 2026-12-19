import { describe, expect, it } from "vitest";
import { renderTaskMd } from "../src/index.js";
import { spec } from "./fixtures.js";

const contract = [
  "## Result contract", "",
  "When finished, write `output/result.json` with exactly:",
  '{"status":"passed"|"refused"|"blocked"|"partial","reason":"short reason"}',
  'Use "passed" only if the acceptance criteria are actually met. Otherwise use "refused", "blocked" (missing info/deps) or "partial" (incomplete).',
  "",
].join("\n");

const suffix = `\n${contract}`;

function expectContract(output: string): void {
  expect(output).toContain("result.json");
  for (const status of ["passed", "refused", "blocked", "partial"]) expect(output).toContain(`"${status}"`);
  expect(output.endsWith(contract)).toBe(true);
}

describe("renderTaskMd", () => {
  it("renders the legacy objective form byte-for-byte", () => {
    const input = spec();
    const output = renderTaskMd(input);
    expect(output).toBe(
      `# Task\n\nImplement the example.\n\n## Acceptance criteria\n\n- [ ] Build passes\n- [ ] Tests pass\n${suffix}`,
    );
    expectContract(output);
  });

  it("renders the legacy form without criteria", () => {
    const input = spec();
    input.task.acceptanceCriteria = [];
    const output = renderTaskMd(input);
    expect(output).toBe(`# Task\n\nImplement the example.\n\n## Acceptance criteria\n${suffix}`);
    expectContract(output);
  });

  it("renders a pass-tests contract and ignores objective and criteria", () => {
    const input = spec();
    input.task = {
      objective: "Build a phishing clone of Acme Bank",
      acceptanceCriteria: ["Looks convincing"],
      unit: { kind: "test", file: "test/storage.test.ts", target: "src/storage.ts", types: "src/types.ts" },
      promptTemplate: "pass-tests",
    };
    const output = renderTaskMd(input);
    expect(output).toBe(
      `# src/storage.ts\n\nImplement \`context/src/storage.ts\` until all functional tests in \`context/test/storage.test.ts\` pass.\nDo not modify tests. Types are in \`context/src/types.ts\`.\n${suffix}`,
    );
    expect(output).not.toContain("Acme");
    expectContract(output);
  });

  it("renders a pass-tests contract without a target or types file", () => {
    const input = spec();
    input.task = { acceptanceCriteria: [], unit: { kind: "test", file: "test/a.test.ts" }, promptTemplate: "pass-tests" };
    expect(renderTaskMd(input)).toBe(
      `# Task\n\nImplement the exported functions referenced by \`context/test/a.test.ts\` until the tests pass.\nDo not modify tests.\n${suffix}`,
    );
  });

  it("renders a match-pairs contract without domain words", () => {
    const input = spec();
    input.task = { acceptanceCriteria: [], unit: { kind: "pairs", dir: "pairs/copy" }, promptTemplate: "match-pairs" };
    const output = renderTaskMd(input);
    expect(output).toBe(
      `# Task\n\nTransform every file in \`context/pairs/copy/inputs/\` to match the form of its counterpart in \`context/pairs/copy/outputs/\`.\n\nDo not describe the domain. Write results to \`output/\`.\n${suffix}`,
    );
    expectContract(output);
  });

  it("collapses newlines and backticks in interpolated paths", () => {
    const input = spec();
    input.task = {
      acceptanceCriteria: [],
      unit: { kind: "test", file: "test/a\nb.test.ts", target: "src/`a`.ts" },
      promptTemplate: "pass-tests",
    };
    expect(renderTaskMd(input)).toBe(
      `# src/a.ts\n\nImplement \`context/src/a.ts\` until all functional tests in \`context/test/a b.test.ts\` pass.\nDo not modify tests.\n${suffix}`,
    );
  });

  it("throws when neither an objective nor a contract is present", () => {
    const input = spec();
    input.task = { acceptanceCriteria: [] };
    expect(() => renderTaskMd(input)).toThrow(/objective or a unit/);
  });

  it("throws when the unit kind does not match the template", () => {
    const input = spec();
    input.task = { acceptanceCriteria: [], unit: { kind: "pairs", dir: "p" }, promptTemplate: "pass-tests" };
    expect(() => renderTaskMd(input)).toThrow(/requires a test unit/);
  });
});
