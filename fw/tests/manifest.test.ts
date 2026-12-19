import { describe, expect, it } from "vitest";
import { buildManifest } from "../src/index.js";
import type { CellSpec } from "../src/index.js";

function spec(): CellSpec {
  return {
    id: "cell-15",
    task: { objective: "private objective", acceptanceCriteria: ["private criterion"] },
    context: {
      files: [{ kind: "file", path: "src/types.ts", classification: "TECHNICAL", source: "/private/origin" }],
      facts: [{ kind: "fact", value: "private fact", classification: "BUSINESS_SENSITIVE" }],
      interfaces: [{ kind: "interface", name: "PrivateName", content: "private interface", classification: "TECHNICAL" }],
    },
    policy: { clearance: "LEVEL_2", network: "none", shell: "restricted", git: "none", filesystem: "cell-only" },
    provenance: { missionId: "private mission", createdAt: "2026-09-14T00:00:00.000Z" },
  };
}

describe("buildManifest", () => {
  it("copies only identifiers, clearance, and counts", () => {
    const input = spec();
    const before = structuredClone(input);
    const blocked = {
      credentials: ["sk-super-secret-123456789012345", "PASSWORD=supersecret"],
      missionFacts: ["confidential strategy"],
      identities: ["jane@example.com", "@private_handle", "Private Org"],
    };
    const manifest = buildManifest(input, blocked);
    expect(manifest).toEqual({ cellId: "cell-15", clearance: "LEVEL_2", exposed: { files: 1, facts: 1, interfaces: 1 }, blocked: { credentials: 2, missionFacts: 1, identities: 3 } });
    const json = JSON.stringify(manifest);
    for (const value of Object.values(blocked).flat()) expect(json).not.toContain(value);
    expect(json).not.toContain("private");
    expect(json).not.toContain("src/types.ts");
    expect(input).toEqual(before);
    blocked.credentials.push("another secret");
    expect(manifest.blocked.credentials).toBe(2);
  });

  it("defaults omitted interfaces to zero and counts duplicate blocked entries", () => {
    const input = spec();
    input.context = { files: [], facts: [] };
    expect(buildManifest(input, { credentials: ["same", "same"], missionFacts: [], identities: [] })).toMatchObject({
      exposed: { files: 0, facts: 0, interfaces: 0 }, blocked: { credentials: 2, missionFacts: 0, identities: 0 },
    });
  });
});
