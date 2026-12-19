import { describe, expect, it } from "vitest";
import { toDot, toJson, topologicalOrder } from "../src/dag.js";
import type { MissionGraph, TaskNode } from "../src/dag.js";

function makeGraph(overrides: Partial<MissionGraph> = {}): MissionGraph {
  return {
    missionId: "m1",
    nodes: [],
    ...overrides,
  };
}

function n(
  id: string,
  parts: Partial<TaskNode> = {},
): TaskNode {
  return {
    id,
    label: `Task ${id}`,
    clearance: "LEVEL_1",
    status: "pending",
    dependencies: [],
    ...parts,
  };
}

describe("toDot", () => {
  it("contains every node id", () => {
    const g = makeGraph({
      nodes: [
        n("t1", { status: "done" }),
        n("t2", { status: "running" }),
        n("t3", { status: "failed" }),
      ],
    });
    const dot = toDot(g);
    expect(dot).toContain('"t1"');
    expect(dot).toContain('"t2"');
    expect(dot).toContain('"t3"');
  });

  it("contains every dependency edge", () => {
    const g = makeGraph({
      nodes: [
        n("t1", { dependencies: [] }),
        n("t2", { dependencies: ["t1"] }),
        n("t3", { dependencies: ["t1", "t2"] }),
      ],
    });
    const dot = toDot(g);
    expect(dot).toContain('"t1" -> "t2"');
    expect(dot).toContain('"t1" -> "t3"');
    expect(dot).toContain('"t2" -> "t3"');
  });

  it("contains status colors for all four statuses", () => {
    const g = makeGraph({
      nodes: [
        n("t1", { status: "done" }),
        n("t2", { status: "running" }),
        n("t3", { status: "failed" }),
        n("t4", { status: "pending" }),
      ],
    });
    const dot = toDot(g);
    expect(dot).toContain("#3FB68B");
    expect(dot).toContain("#E0B040");
    expect(dot).toContain("#D05353");
    expect(dot).toContain("#8B98A9");
  });

  it("starts with valid digraph header", () => {
    const g = makeGraph({ nodes: [n("t1")] });
    const dot = toDot(g);
    expect(dot).toMatch(/^digraph \{/);
    expect(dot).toMatch(/\}\n$/);
  });

  it("is deterministic across two calls", () => {
    const g = makeGraph({
      nodes: [
        n("t2", { dependencies: ["t3"] }),
        n("t1", { dependencies: ["t2"] }),
        n("t3", { dependencies: [] }),
      ],
    });
    const a = toDot(g);
    const b = toDot(g);
    expect(a).toBe(b);
  });

  it("empty nodes still produces valid DOT", () => {
    const g = makeGraph({ nodes: [] });
    const dot = toDot(g);
    expect(dot).toMatch(/^digraph \{/);
    expect(dot).toMatch(/\}\n$/);
  });
});

describe("toJson", () => {
  it("edges sorted by from then to", () => {
    const g = makeGraph({
      nodes: [
        n("t3", { dependencies: ["t1"] }),
        n("t2", { dependencies: ["t1", "t3"] }),
        n("t1", { dependencies: [] }),
      ],
    });
    const parsed = JSON.parse(toJson(g));
    expect(parsed.edges).toEqual([
      { from: "t1", to: "t2" },
      { from: "t1", to: "t3" },
      { from: "t3", to: "t2" },
    ]);
  });

  it("round-trip consistent with input", () => {
    const g = makeGraph({
      nodes: [
        n("t1", { clearance: "LEVEL_3", status: "done", dependencies: [] }),
        n("t2", { clearance: "LEVEL_2", status: "running", dependencies: ["t1"] }),
      ],
    });
    const json = toJson(g);
    const parsed = JSON.parse(json);
    expect(parsed.nodes).toHaveLength(2);
    expect(parsed.nodes[0].id).toBe("t1");
    expect(parsed.nodes[0].clearance).toBe("LEVEL_3");
    expect(parsed.nodes[0].status).toBe("done");
    expect(parsed.nodes[1].dependencies).toEqual(["t1"]);
    expect(parsed.edges).toEqual([{ from: "t1", to: "t2" }]);
  });

  it("uses 2-space indent", () => {
    const g = makeGraph({ nodes: [n("t1")] });
    const json = toJson(g);
    const lines = json.split("\n");
    for (const line of lines.slice(1, -1)) {
      expect(line).toMatch(/^  /);
    }
  });
});

describe("topologicalOrder", () => {
  it("linear chain", () => {
    const g = makeGraph({
      nodes: [
        n("t1", { dependencies: [] }),
        n("t2", { dependencies: ["t1"] }),
        n("t3", { dependencies: ["t2"] }),
      ],
    });
    expect(topologicalOrder(g)).toEqual(["t1", "t2", "t3"]);
  });

  it("diamond graph", () => {
    const g = makeGraph({
      nodes: [
        n("t1", { dependencies: [] }),
        n("t2", { dependencies: ["t1"] }),
        n("t3", { dependencies: ["t1"] }),
        n("t4", { dependencies: ["t2", "t3"] }),
      ],
    });
    const order = topologicalOrder(g);
    expect(order.indexOf("t1")).toBeLessThan(order.indexOf("t2"));
    expect(order.indexOf("t1")).toBeLessThan(order.indexOf("t3"));
    expect(order.indexOf("t2")).toBeLessThan(order.indexOf("t4"));
    expect(order.indexOf("t3")).toBeLessThan(order.indexOf("t4"));
  });

  it("every dep precedes its dependent", () => {
    const g = makeGraph({
      nodes: [
        n("t1", { dependencies: ["t3"] }),
        n("t2", { dependencies: ["t1"] }),
        n("t3", { dependencies: ["t4"] }),
        n("t4", { dependencies: [] }),
      ],
    });
    const order = topologicalOrder(g);
    const idx = (id: string) => order.indexOf(id);
    expect(idx("t4")).toBeLessThan(idx("t3"));
    expect(idx("t3")).toBeLessThan(idx("t1"));
    expect(idx("t1")).toBeLessThan(idx("t2"));
  });

  it("cycle throws with cycle member named", () => {
    const g = makeGraph({
      nodes: [
        n("t1", { dependencies: ["t2"] }),
        n("t2", { dependencies: ["t3"] }),
        n("t3", { dependencies: ["t1"] }),
      ],
    });
    expect(() => topologicalOrder(g)).toThrow("Cycle");
    expect(() => topologicalOrder(g)).toThrow("t1");
    expect(() => topologicalOrder(g)).toThrow("t3");
  });

  it("empty nodes returns []", () => {
    const g = makeGraph({ nodes: [] });
    expect(topologicalOrder(g)).toEqual([]);
  });
});