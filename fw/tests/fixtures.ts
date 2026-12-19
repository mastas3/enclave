import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach } from "vitest";
import type { CellSpec } from "../src/index.js";

const fixtures = new Set<string>();

export function fixture(): string {
  // Keep every fixture within this standalone task's directory.
  const parent = path.resolve("tests/tmp");
  fs.mkdirSync(parent, { recursive: true });
  const directory = fs.mkdtempSync(path.join(parent, "wb-"));
  fixtures.add(directory);
  return directory;
}

afterEach(() => {
  for (const directory of fixtures) fs.rmSync(directory, { recursive: true, force: true });
  fixtures.clear();
});

export function spec(): CellSpec {
  return {
    id: "cell-1",
    task: { objective: "Implement the example.", acceptanceCriteria: ["Build passes", "Tests pass"] },
    context: { files: [], facts: [] },
    policy: { clearance: "LEVEL_1", network: "none", shell: "restricted", git: "none", filesystem: "cell-only" },
    provenance: { missionId: "mission-test", createdAt: "2026-09-14T00:00:00Z" },
  };
}

export function source(directory: string, relative: string, content = "approved content\n"): string {
  const filename = path.join(directory, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, content);
  return filename;
}
