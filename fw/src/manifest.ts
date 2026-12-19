import type { CellSpec, Clearance } from "./types.js";

export interface ExposureManifest {
  cellId: string;
  clearance: Clearance;
  exposed: { files: number; facts: number; interfaces: number };
  blocked: { credentials: number; missionFacts: number; identities: number };
}

export function buildManifest(spec: CellSpec, blocked: { credentials: string[]; missionFacts: string[]; identities: string[] }): ExposureManifest {
  return {
    cellId: spec.id,
    clearance: spec.policy.clearance,
    exposed: {
      files: spec.context.files.length,
      facts: spec.context.facts.length,
      interfaces: spec.context.interfaces?.length ?? 0,
    },
    blocked: {
      credentials: blocked.credentials.length,
      missionFacts: blocked.missionFacts.length,
      identities: blocked.identities.length,
    },
  };
}
