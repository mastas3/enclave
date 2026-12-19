import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import type { CellSpec } from "./types.js";

function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return "[" + value.map((v) => canonicalStringify(v)).join(",") + "]";
  }
  const keys = Object.keys(value as Record<string, unknown>).sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonicalStringify((value as Record<string, unknown>)[k]!)).join(",") + "}";
}

export function hashSpec(spec: CellSpec): string {
  return createHash("sha256").update(canonicalStringify(spec)).digest("hex");
}

async function hashDir(hash: ReturnType<typeof createHash>, dirPath: string, basePath: string, isTop: boolean): Promise<void> {
  const entries = await readdir(dirPath, { withFileTypes: true });
  const sorted = entries
    .filter((e) => !(isTop && e.name === ".home"))
    .sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of sorted) {
    const fullPath = join(dirPath, entry.name);
    if (entry.isSymbolicLink()) {
      throw new Error(`Symlink not allowed: ${fullPath}`);
    }
    if (entry.isDirectory()) {
      await hashDir(hash, fullPath, basePath, false);
    }
    if (entry.isFile()) {
      const relPath = relative(basePath, fullPath);
      const content = await readFile(fullPath);
      hash.update(relPath);
      hash.update("\0");
      hash.update(String(content.length));
      hash.update("\0");
      hash.update(createHash("sha256").update(content).digest());
      hash.update("\0");
    }
  }
}

export async function hashCellDir(cellDir: string): Promise<string> {
  const resolvedDir = resolve(cellDir);
  const hash = createHash("sha256");
  await hashDir(hash, resolvedDir, resolvedDir, true);
  return hash.digest("hex");
}

export interface ExecutionRecord {
  cellId: string;
  specHash: string;
  contentHash: string;
  startedAt: string;
  policy: CellSpec["policy"];
}

export function writeExecutionRecord(recordDir: string, record: ExecutionRecord): string {
  const dir = resolve(recordDir);
  mkdirSync(dir, { recursive: true });
  const filePath = join(dir, "execution.json");

  if (existsSync(filePath)) {
    const existing = JSON.parse(readFileSync(filePath, "utf8")) as ExecutionRecord;
    if (existing.specHash !== record.specHash || existing.contentHash !== record.contentHash) {
      throw new Error(
        `Immutable execution.json differs: specHash ${existing.specHash} vs ${record.specHash}, contentHash ${existing.contentHash} vs ${record.contentHash}`,
      );
    }
  }

  writeFileSync(filePath, JSON.stringify(record, null, 2) + "\n", "utf8");
  return filePath;
}