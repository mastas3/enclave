import type { Clearance } from "./types.js";

export interface TaskNode {
  id: string;
  label: string;
  clearance: Clearance;
  status: "pending" | "running" | "done" | "failed";
  dependencies: string[];
  metrics?: { files: number; bytes: number; authorityScore: number };
}

export interface MissionGraph {
  missionId: string;
  nodes: TaskNode[];
}

const STATUS_COLORS: Record<string, string> = {
  done: "#3FB68B",
  running: "#E0B040",
  failed: "#D05353",
  pending: "#8B98A9",
};

function escapeDot(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");
}

export function toDot(graph: MissionGraph): string {
  const lines: string[] = ['digraph {'];
  lines.push('  rankdir=TB;');

  for (const node of graph.nodes) {
    const label = `${node.id}\\n${escapeDot(node.label)}\\nclearance ${node.clearance}\\nstatus ${node.status}`;
    const color = STATUS_COLORS[node.status] ?? "#8B98A9";
    lines.push(`  "${node.id}" [label="${label}" fillcolor="${color}" style=filled];`);
  }

  for (const node of graph.nodes) {
    const sorted = [...node.dependencies].sort();
    for (const dep of sorted) {
      lines.push(`  "${dep}" -> "${node.id}";`);
    }
  }

  lines.push('  subgraph "legend" {');
  lines.push('    label="Legend";');
  lines.push('    rankdir=TB;');
  for (const [status, color] of Object.entries(STATUS_COLORS)) {
    lines.push(`    "${status}" [label="${status}" fillcolor="${color}" style=filled shape=box];`);
  }
  lines.push('  }');
  lines.push('}');

  return lines.join("\n") + "\n";
}

export function toJson(graph: MissionGraph): string {
  const edges: { from: string; to: string }[] = [];
  for (const node of graph.nodes) {
    for (const dep of node.dependencies) {
      edges.push({ from: dep, to: node.id });
    }
  }
  edges.sort((a, b) => {
    if (a.from !== b.from) return a.from < b.from ? -1 : 1;
    return a.to < b.to ? -1 : 1;
  });

  return JSON.stringify({ nodes: graph.nodes, edges }, null, 2);
}

export function topologicalOrder(graph: MissionGraph): string[] {
  const { nodes } = graph;
  const nodeMap = new Map<string, TaskNode>();
  for (const n of nodes) {
    nodeMap.set(n.id, n);
  }

  const inDegree = new Map<string, number>();
  for (const n of nodes) {
    inDegree.set(n.id, 0);
  }
  for (const n of nodes) {
    for (const dep of n.dependencies) {
      if (nodeMap.has(dep)) {
        inDegree.set(n.id, (inDegree.get(n.id) ?? 0) + 1);
      }
    }
  }

  const queue: string[] = [];
  for (const n of nodes) {
    if ((inDegree.get(n.id) ?? 0) === 0) {
      queue.push(n.id);
    }
  }

  const result: string[] = [];
  while (queue.length > 0) {
    const id = queue.shift()!;
    result.push(id);
    for (const n of nodes) {
      if (n.dependencies.includes(id)) {
        const deg = (inDegree.get(n.id) ?? 0) - 1;
        inDegree.set(n.id, deg);
        if (deg === 0) {
          queue.push(n.id);
        }
      }
    }
  }

  if (result.length !== nodes.length) {
    const cycleMembers = nodes
      .filter((n) => !result.includes(n.id))
      .map((n) => n.id)
      .sort();
    throw new Error(`Cycle detected involving: ${cycleMembers.join(", ")}`);
  }

  return result;
}