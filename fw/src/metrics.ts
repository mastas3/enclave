import type { CellSpec, Classification } from "./types.js";

export interface ContextExposure {
  files: number;
  bytes: number;
  facts: number;
  interfaces: number;
  classificationCounts: Partial<Record<Classification, number>>;
  secretsPresent: number;
}

export interface AuthoritySurface {
  network: boolean;
  shell: boolean;
  git: boolean;
  credentials: boolean;
  score: number;
}

export interface CellMetrics {
  cellId: string;
  exposure: ContextExposure;
  authority: AuthoritySurface;
}

export function computeCellMetrics(
  spec: CellSpec,
  bytesByFile: Record<string, number>,
  blockedSecrets: number,
): CellMetrics {
  const { files, facts } = spec.context;
  const interfaces = spec.context.interfaces ?? [];

  let totalBytes = 0;
  for (const file of files) {
    totalBytes += bytesByFile[file.path] ?? 0;
  }

  const classificationCounts: Partial<Record<Classification, number>> = {};
  const allItems = [...files, ...facts, ...interfaces];
  for (const item of allItems) {
    const c = item.classification;
    classificationCounts[c] = (classificationCounts[c] ?? 0) + 1;
  }

  const network = spec.policy.network !== "none";
  const shell = spec.policy.shell === "full";
  const git = spec.policy.git !== "none";
  const credentials = allItems.some(
    (item) => item.classification === "CREDENTIAL" || item.classification === "SECRET",
  );
  const score = [network, shell, git, credentials].filter(Boolean).length;

  return {
    cellId: spec.id,
    exposure: {
      files: files.length,
      bytes: totalBytes,
      facts: facts.length,
      interfaces: interfaces.length,
      classificationCounts,
      secretsPresent: blockedSecrets,
    },
    authority: { network, shell, git, credentials, score },
  };
}

export function summarizeMetrics(cells: CellMetrics[]): {
  totalFiles: number;
  totalBytes: number;
  maxAuthorityScore: number;
  cellsWithNetwork: number;
  cellsWithCredentials: number;
  averageFilesPerCell: number;
} {
  if (cells.length === 0) {
    return {
      totalFiles: 0,
      totalBytes: 0,
      maxAuthorityScore: 0,
      cellsWithNetwork: 0,
      cellsWithCredentials: 0,
      averageFilesPerCell: 0,
    };
  }

  let totalFiles = 0;
  let totalBytes = 0;
  let maxAuthorityScore = 0;
  let cellsWithNetwork = 0;
  let cellsWithCredentials = 0;

  for (const cell of cells) {
    totalFiles += cell.exposure.files;
    totalBytes += cell.exposure.bytes;
    maxAuthorityScore = Math.max(maxAuthorityScore, cell.authority.score);
    if (cell.authority.network) cellsWithNetwork++;
    if (cell.authority.credentials) cellsWithCredentials++;
  }

  return {
    totalFiles,
    totalBytes,
    maxAuthorityScore,
    cellsWithNetwork,
    cellsWithCredentials,
    averageFilesPerCell: totalFiles / cells.length,
  };
}