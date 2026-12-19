import * as fs from "node:fs";
import * as path from "node:path";
import { renderTaskMd } from "./draft.js";
import type { CellSpec, CellTask, Clearance, TaskUnit } from "./types.js";

const SOURCE_EXTENSIONS = [".ts", ".tsx", ".js", ".mjs", ".cjs", ".jsx", ".json"];
const SKIP_DIRS = new Set(["node_modules", ".git", ".enclave", "dist", "build", "coverage"]);

export interface PlanOptions {
  repo: string;
  tests: string[];
  pairs?: string[] | undefined;
  wiring?: boolean | undefined;
  missionId: string;
  notes?: string | undefined;
  banned?: string[] | undefined;
  clearance?: Clearance | undefined;
  network?: CellSpec["policy"]["network"] | undefined;
  maxFilesPerCell?: number | undefined;
  createdAt?: string | undefined;
}

export interface PlannedCell {
  id: string;
  spec: CellSpec;
  taskMd: string;
}

export interface PlanResult {
  cells: PlannedCell[];
  leakedTerms: string[];
  warnings: string[];
}

export class PlanError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlanError";
  }
}

function toPosix(value: string): string {
  return value.split(path.sep).join("/");
}

function repoRelative(repo: string, absolute: string): string | undefined {
  const relative = toPosix(path.relative(repo, absolute));
  if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) return undefined;
  return relative;
}

function readImports(content: string): string[] {
  const found = new Set<string>();
  const patterns = [
    /(?:^|[^.\w])import\s+(?:type\s+)?(?:[\w*{}\s,$]+from\s+)?["']([^"']+)["']/g,
    /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g,
    /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of content.matchAll(pattern)) {
      const specifier = match[1];
      if (specifier && (specifier.startsWith("./") || specifier.startsWith("../"))) found.add(specifier);
    }
  }
  return [...found];
}

function resolveSpecifier(repo: string, importer: string, specifier: string): string | undefined {
  const base = path.resolve(path.dirname(importer), specifier);
  const candidates = [base, ...SOURCE_EXTENSIONS.map((extension) => `${base}${extension}`)];
  candidates.push(...SOURCE_EXTENSIONS.map((extension) => path.join(base, `index${extension}`)));
  for (const candidate of candidates) {
    let stat: fs.Stats;
    try {
      stat = fs.statSync(candidate);
    } catch {
      continue;
    }
    if (!stat.isFile()) continue;
    const relative = repoRelative(repo, candidate);
    if (!relative) continue;
    if (relative.split("/").some((part) => SKIP_DIRS.has(part) || part.startsWith("."))) continue;
    return path.resolve(candidate);
  }
  return undefined;
}

function collectFiles(repo: string, testFile: string, maxFiles: number): { files: string[]; target?: string; types?: string } {
  const queue: Array<{ absolute: string; depth: number }> = [{ absolute: testFile, depth: 0 }];
  const seen = new Set<string>([testFile]);
  const files: string[] = [];
  let target: string | undefined;
  let types: string | undefined;
  while (queue.length > 0) {
    const current = queue.shift()!;
    const relative = repoRelative(repo, current.absolute);
    if (relative) files.push(relative);
    if (files.length > maxFiles) {
      throw new PlanError(`cell for ${toPosix(path.relative(repo, testFile))} needs more than ${maxFiles} files; split the test`);
    }
    if (current.depth >= 3) continue;
    let content: string;
    try {
      content = fs.readFileSync(current.absolute, "utf8");
    } catch {
      continue;
    }
    for (const specifier of readImports(content)) {
      const resolved = resolveSpecifier(repo, current.absolute, specifier);
      if (!resolved || seen.has(resolved)) continue;
      seen.add(resolved);
      queue.push({ absolute: resolved, depth: current.depth + 1 });
      const imported = repoRelative(repo, resolved);
      if (!imported) continue;
      if (/(^|\/)types?\.(ts|d\.ts)$|\.d\.ts$/.test(imported)) { if (!types) types = imported; continue; }
      if (!/(\.test\.|\.spec\.|^tests?\/)/.test(imported) && !target) target = imported;
    }
  }
  return { files: files.sort(), ...(target ? { target } : {}), ...(types ? { types } : {}) };
}

function listPairFiles(root: string): string[] {
  const files: string[] = [];
  const walk = (absolute: string, prefix: string): void => {
    for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const child = path.join(absolute, entry.name);
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      let stat: fs.Stats;
      try {
        stat = fs.statSync(child);
      } catch {
        continue;
      }
      if (stat.isDirectory()) walk(child, relative);
      else if (stat.isFile()) files.push(relative);
    }
  };
  walk(root, "");
  return files.sort();
}

function collectPairFiles(repo: string, group: string, maxFiles: number): { dir: string; files: string[] } {
  const absolute = path.resolve(repo, group);
  const relative = repoRelative(repo, absolute);
  if (!relative) throw new PlanError(`pair group outside repo: ${group}`);
  if (!fs.existsSync(absolute) || !fs.statSync(absolute).isDirectory()) throw new PlanError(`pair group not found: ${group}`);
  const dir = relative.replace(/\/+$/, "");
  const inputsDir = path.join(absolute, "inputs");
  const outputsDir = path.join(absolute, "outputs");
  if (!fs.existsSync(inputsDir) || !fs.statSync(inputsDir).isDirectory()) {
    throw new PlanError(`pair group ${dir} is missing inputs/`);
  }
  if (!fs.existsSync(outputsDir) || !fs.statSync(outputsDir).isDirectory()) {
    throw new PlanError(`pair group ${dir} is missing outputs/`);
  }
  const inputs = listPairFiles(inputsDir);
  const outputs = listPairFiles(outputsDir);
  if (inputs.length === 0) throw new PlanError(`pair group ${dir} has no files in inputs/`);
  const provided = new Set(outputs);
  for (const file of inputs) {
    if (!provided.has(file)) throw new PlanError(`pair group ${dir} is missing outputs/${file}`);
  }
  const files = [
    ...inputs.map((file) => `${dir}/inputs/${file}`),
    ...outputs.map((file) => `${dir}/outputs/${file}`),
  ].sort();
  if (files.length > maxFiles) {
    throw new PlanError(`pair group ${dir} needs more than ${maxFiles} files; split the pair group`);
  }
  return { dir, files };
}

function cellLetter(index: number): string {
  const letter = String.fromCharCode(97 + (index % 26));
  return index < 26 ? letter : `${letter}${Math.floor(index / 26)}`;
}

function buildSpec(repo: string, id: string, task: CellTask, files: string[], clearance: Clearance, network: CellSpec["policy"]["network"], missionId: string, createdAt: string): CellSpec {
  return {
    id,
    task,
    context: {
      files: files.map((file) => ({
        kind: "file" as const,
        path: file,
        classification: "TECHNICAL" as const,
        source: path.join(repo, file),
        reason: "unit under test",
      })),
      facts: [],
    },
    policy: { clearance, network, shell: "restricted", git: "none", filesystem: "cell-only" },
    provenance: { missionId, createdAt },
  };
}

function capitalizedTerms(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(/\b[A-Z][A-Za-z0-9]{2,}\b/g)) found.add(match[0]);
  return [...found];
}

export function plan(opts: PlanOptions): PlanResult {
  const repo = path.resolve(opts.repo);
  if (!fs.existsSync(repo) || !fs.statSync(repo).isDirectory()) throw new PlanError(`repo not found: ${repo}`);
  const pairs = opts.pairs ?? [];
  if (opts.tests.length === 0 && pairs.length === 0) throw new PlanError("no test files given");
  const maxFiles = opts.maxFilesPerCell ?? 25;
  const clearance = opts.clearance ?? "LEVEL_1";
  const network = opts.network ?? "full";
  const createdAt = opts.createdAt ?? new Date().toISOString();
  const warnings: string[] = [];
  const cells: PlannedCell[] = [];
  const allFiles = new Set<string>();
  let cellIndex = 0;

  for (const test of opts.tests) {
    const absolute = path.resolve(repo, test);
    if (!fs.existsSync(absolute)) throw new PlanError(`test file not found: ${test}`);
    if (!repoRelative(repo, absolute)) throw new PlanError(`test file outside repo: ${test}`);
    const collected = collectFiles(repo, absolute, maxFiles);
    for (const file of collected.files) allFiles.add(file);
    const unit: TaskUnit = {
      kind: "test",
      file: toPosix(test),
      ...(collected.target ? { target: collected.target } : {}),
      ...(collected.types ? { types: collected.types } : {}),
    };
    const id = `cell-${cellLetter(cellIndex++)}`;
    const task: CellTask = { acceptanceCriteria: [], unit, promptTemplate: "pass-tests" };
    const spec = buildSpec(repo, id, task, collected.files, clearance, network, opts.missionId, createdAt);
    cells.push({ id, spec, taskMd: renderTaskMd(spec) });
  }

  for (const group of pairs) {
    const collected = collectPairFiles(repo, group, maxFiles);
    for (const file of collected.files) allFiles.add(file);
    const unit: TaskUnit = { kind: "pairs", dir: collected.dir };
    const id = `cell-${cellLetter(cellIndex++)}`;
    const task: CellTask = { acceptanceCriteria: [], unit, promptTemplate: "match-pairs" };
    const spec = buildSpec(repo, id, task, collected.files, clearance, network, opts.missionId, createdAt);
    cells.push({ id, spec, taskMd: renderTaskMd(spec) });
  }

  if (cells.length > 1 && opts.wiring) {
    const id = "cell-wiring";
    const task: CellTask = {
      objective: "Integrate the generated modules until the whole test suite passes.",
      acceptanceCriteria: ["All planned tests pass", "No generated module is left unconnected"],
    };
    const spec = buildSpec(repo, id, task, [...allFiles].sort(), clearance, network, opts.missionId, createdAt);
    cells.push({ id, spec, taskMd: renderTaskMd(spec) });
  }

  const candidates = new Set([...(opts.banned ?? []), ...(opts.notes ? capitalizedTerms(fs.readFileSync(opts.notes, "utf8")) : [])]);
  const leaked = new Set<string>();
  for (const term of candidates) {
    if (cells.some((cell) => cell.taskMd.toLowerCase().includes(term.toLowerCase()))) leaked.add(term);
  }
  if (leaked.size > 0) warnings.push(`task.md leaks: ${[...leaked].join(", ")}`);

  return { cells, leakedTerms: [...leaked].sort(), warnings };
}

export function writePlan(result: PlanResult, outDir: string): string[] {
  const written: string[] = [];
  for (const cell of result.cells) {
    const dir = path.join(outDir, cell.id);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "spec.json");
    fs.writeFileSync(file, `${JSON.stringify(cell.spec, null, 2)}\n`);
    written.push(file);
  }
  return written;
}
