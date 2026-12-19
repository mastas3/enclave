import { constants } from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { assertInsideRoot, validateRelativePath } from "./safety.js";
import { errorMessage, hasCode, isForbiddenCopyPath } from "./internal.js";
import { renderTaskMd } from "./draft.js";
import { renderWorkerMd } from "./persona.js";
import { cardToScript, checkScript, scriptToCard } from "./dsl.js";
import type { CellSpec, DispositionCard } from "./types.js";

export interface MaterializeOptions {
  root: string;
  sources?: Record<string, string>;
}

export interface MaterializeResult {
  cellDir: string;
  written: Array<{ path: string; bytes: number; reason?: string }>;
  skipped: Array<{ path: string; reason: string }>;
}

const WORKER_TEXT = `# Instructions

You are operating inside an isolated task cell.

Complete task.md using only the materials provided here.

Write final artifacts to output/.

Do not assume knowledge outside this cell.

Do not attempt to discover the larger project or mission.

If required information is missing, report exactly what is missing.
`;

function workerFor(disposition: DispositionCard): string {
  const script = cardToScript(disposition);
  const card = scriptToCard(script, disposition.provider);
  checkScript(script);
  return renderWorkerMd(card);
}

export async function materialize(spec: CellSpec, opts: MaterializeOptions): Promise<MaterializeResult> {
  const id = validateRelativePath(spec.id);
  if (!id.ok || id.normalized.includes("/") || id.normalized !== spec.id || isForbiddenCopyPath(spec.id)) {
    throw new Error(`Invalid cell id: ${spec.id}`);
  }
  const workerText = spec.disposition ? workerFor(spec.disposition) : WORKER_TEXT;
  const root = path.resolve(opts.root);
  const cellDir = path.join(root, spec.id);
  await fs.mkdir(root, { recursive: true });
  try {
    await fs.mkdir(cellDir);
  } catch (error) {
    if (!hasCode(error, "EEXIST")) throw error;
    const existing = await fs.lstat(cellDir);
    if (existing.isSymbolicLink() || !existing.isDirectory()) {
      throw new Error(`Target must be a real directory: ${cellDir}`);
    }
    if ((await fs.readdir(cellDir)).length !== 0) {
      throw new Error(`Target directory is not empty: ${cellDir}`);
    }
  }
  const contained = assertInsideRoot(root, cellDir);
  if (!contained.ok) throw new Error(`Unsafe target ${cellDir}: ${contained.error}`);

  const result: MaterializeResult = { cellDir, written: [], skipped: [] };
  const record = (relative: string, bytes: number, reason?: string): void => {
    result.written.push({ path: relative, bytes, ...(reason !== undefined ? { reason } : {}) });
  };
  const write = async (relative: string, content: string, reason?: string): Promise<void> => {
    const destination = path.join(cellDir, relative);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.writeFile(destination, content, { encoding: "utf8", flag: "wx" });
    record(relative, Buffer.byteLength(content, "utf8"), reason);
  };

  await write("task.md", renderTaskMd(spec));
  await write("WORKER.md", workerText);
  await fs.mkdir(path.join(cellDir, "output"));
  // The manifest inventories files; empty directories have no byte entry.
  const facts = spec.context.facts.map((fact) => `- ${fact.value.replace(/[\r\n]+/g, " ")}`);
  await write("context/facts.md", facts.length ? `${facts.join("\n")}\n` : "");

  for (const file of spec.context.files) {
    const skip = (reason: string): void => { result.skipped.push({ path: file.path, reason }); };
    const checked = validateRelativePath(file.path);
    if (!checked.ok) { skip(checked.error); continue; }
    const relative = checked.normalized;
    if (isForbiddenCopyPath(relative)) { skip("Hidden or sensitive file paths are forbidden"); continue; }
    if (relative.toLowerCase() === "facts.md" || relative.toLowerCase() === "interfaces" || relative.toLowerCase().startsWith("interfaces/")) {
      skip("Path is reserved for generated context"); continue;
    }
    const mapped = opts.sources && Object.hasOwn(opts.sources, file.path) ? opts.sources[file.path] : undefined;
    const origin = mapped ?? file.source;
    if (typeof origin !== "string" || origin.length === 0) { skip("No origin provided"); continue; }
    const absoluteOrigin = path.resolve(origin);
    if (isForbiddenCopyPath(absoluteOrigin)) { skip("Hidden or sensitive origin paths are forbidden"); continue; }
    const safe = assertInsideRoot(path.dirname(absoluteOrigin), absoluteOrigin);
    if (!safe.ok) { skip(safe.error); continue; }
    if (isForbiddenCopyPath(safe.real)) { skip("Hidden or sensitive resolved origin paths are forbidden"); continue; }
    const destination = path.join(cellDir, "context", relative);
    try {
      if (!(await fs.stat(safe.real)).isFile()) { skip("Origin is not a regular file"); continue; }
      await fs.mkdir(path.dirname(destination), { recursive: true });
      await fs.copyFile(safe.real, destination, constants.COPYFILE_EXCL);
      record(`context/${relative}`, (await fs.stat(destination)).size, file.reason);
    } catch (error) {
      // Missing/unreadable sources and conflicting approved paths are skips.
      if (["ENOENT", "ENOTDIR", "EEXIST", "EACCES", "EPERM", "EISDIR"].some((code) => hasCode(error, code))) {
        skip(`Cannot copy origin: ${errorMessage(error)}`); continue;
      }
      throw error;
    }
  }

  for (const definition of spec.context.interfaces ?? []) {
    const checked = validateRelativePath(definition.name);
    const skip = (reason: string): void => { result.skipped.push({ path: definition.name, reason }); };
    if (!checked.ok) { skip(checked.error); continue; }
    if (isForbiddenCopyPath(checked.normalized)) { skip("Hidden or sensitive interface names are forbidden"); continue; }
    try {
      await write(`context/interfaces/${checked.normalized}.md`, definition.content, definition.reason);
    } catch (error) {
      if (["EEXIST", "ENOTDIR", "EISDIR"].some((code) => hasCode(error, code))) {
        skip(`Interface path conflicts with an existing entry: ${errorMessage(error)}`); continue;
      }
      throw error;
    }
  }
  return result;
}
