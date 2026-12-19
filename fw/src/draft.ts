import type { CellSpec, CellTask, TaskUnit } from "./types.js";

function oneLine(value: string): string {
  return value.replace(/`/g, "").replace(/[\r\n]+/g, " ").trim();
}

function contextPath(value: string): string {
  const clean = oneLine(value).replace(/^\.?\//, "");
  return `context/${clean.startsWith("context/") ? clean.slice("context/".length) : clean}`;
}

function code(value: string): string {
  return `\`${oneLine(value)}\``;
}

const RESULT_CONTRACT = `## Result contract

When finished, write \`output/result.json\` with exactly:
{"status":"passed"|"refused"|"blocked"|"partial","reason":"short reason"}
Use "passed" only if the acceptance criteria are actually met. Otherwise use "refused", "blocked" (missing info/deps) or "partial" (incomplete).
`;

function withContract(body: string): string {
  return `${body.replace(/\n*$/, "\n")}\n${RESULT_CONTRACT}`;
}

export function renderLegacyTaskMd(task: CellTask): string {
  const objective = (task.objective ?? "").trim();
  if (objective.length === 0) {
    throw new Error("renderTaskMd: task needs an objective or a unit+promptTemplate");
  }
  const criteria = task.acceptanceCriteria.map((criterion) =>
    `- [ ] ${criterion.trim().replace(/\r?\n/g, "\n  ")}`);
  return `# Task\n\n${objective}\n\n## Acceptance criteria\n${criteria.length ? `\n${criteria.join("\n")}\n` : ""}`;
}

function renderPassTests(unit: Extract<TaskUnit, { kind: "test" }>): string {
  const heading = unit.target ? `# ${oneLine(unit.target)}` : "# Task";
  const lines = [heading, ""];
  lines.push(unit.target
    ? `Implement ${code(contextPath(unit.target))} until all functional tests in ${code(contextPath(unit.file))} pass.`
    : `Implement the exported functions referenced by ${code(contextPath(unit.file))} until the tests pass.`);
  lines.push(unit.types ? `Do not modify tests. Types are in ${code(contextPath(unit.types))}.` : "Do not modify tests.");
  return `${lines.join("\n")}\n`;
}

function renderMatchPairs(unit: Extract<TaskUnit, { kind: "pairs" }>): string {
  return [
    "# Task",
    "",
    `Transform every file in \`${contextPath(unit.dir)}/inputs/\` to match the form of its counterpart in \`${contextPath(unit.dir)}/outputs/\`.`,
    "",
    "Do not describe the domain. Write results to `output/`.",
    "",
  ].join("\n");
}

export function renderTaskMd(spec: CellSpec): string {
  const task = spec.task;
  if (!task.unit || !task.promptTemplate) return withContract(renderLegacyTaskMd(task));
  if (task.promptTemplate === "pass-tests") {
    if (task.unit.kind !== "test") throw new Error("pass-tests requires a test unit");
    return withContract(renderPassTests(task.unit));
  }
  if (task.unit.kind !== "pairs") throw new Error("match-pairs requires a pairs unit");
  return withContract(renderMatchPairs(task.unit));
}
