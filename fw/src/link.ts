import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

export interface LinkOptions {
  outputsDir: string;
  repo: string;
  testCommand?: string[] | undefined;
  force?: boolean | undefined;
  dryRun?: boolean | undefined;
}

export interface LinkResult {
  copied: string[];
  skipped: Array<{ path: string; reason: string }>;
  tests: { command: string[]; code: number; stdout: string; stderr: string };
}

export class LinkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LinkError";
  }
}

type Candidate =
  | { path: string; kind: "file" }
  | { path: string; kind: "symlink" }
  | { path: string; kind: "other" };

function resolveDirectory(value: string, label: string): string {
  const resolved = path.resolve(value);
  let stat: fs.Stats;
  try {
    stat = fs.statSync(resolved);
  } catch {
    throw new LinkError(`${label} does not exist: ${resolved}`);
  }
  if (!stat.isDirectory()) throw new LinkError(`${label} is not a directory: ${resolved}`);
  return resolved;
}

function orderCells(ids: string[]): string[] {
  const sorted = [...ids].sort();
  const wiring = sorted.indexOf("cell-wiring");
  if (wiring !== -1) {
    sorted.splice(wiring, 1);
    sorted.push("cell-wiring");
  }
  return sorted;
}

function walkOutput(root: string): Candidate[] {
  const found: Candidate[] = [];
  const visit = (directory: string, prefix: string): void => {
    const entries = fs.readdirSync(directory, { withFileTypes: true });
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      const absolute = path.join(directory, entry.name);
      const stat = fs.lstatSync(absolute);
      if (stat.isSymbolicLink()) found.push({ path: relative, kind: "symlink" });
      else if (stat.isDirectory()) visit(absolute, relative);
      else if (stat.isFile()) found.push({ path: relative, kind: "file" });
      else found.push({ path: relative, kind: "other" });
    }
  };
  visit(root, "");
  found.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return found;
}

function unsafePath(relative: string, repo: string): boolean {
  const normalized = relative.replaceAll("\\", "/");
  if (path.posix.isAbsolute(normalized) || path.win32.isAbsolute(relative) || /^[A-Za-z]:/.test(normalized)) {
    return true;
  }
  if (normalized.split("/").includes("..")) return true;
  const destination = path.resolve(repo, normalized);
  const check = path.relative(repo, destination);
  return check === "" || check === ".." || path.isAbsolute(check) || check.startsWith(`..${path.sep}`);
}

function existsAt(filename: string): boolean {
  try {
    fs.lstatSync(filename);
    return true;
  } catch {
    return false;
  }
}

function runTests(repo: string, command: string[]): LinkResult["tests"] {
  const [executable = "npm", ...args] = command;
  const spawned = spawnSync(executable, args, {
    cwd: repo,
    encoding: "utf8",
    shell: false,
    stdio: ["ignore", "pipe", "pipe"],
  });
  return {
    command,
    code: spawned.status ?? 1,
    stdout: spawned.stdout ?? "",
    stderr: spawned.stderr ?? "",
  };
}

export async function link(opts: LinkOptions): Promise<LinkResult> {
  const outputsDir = resolveDirectory(opts.outputsDir, "Outputs directory");
  const repo = resolveDirectory(opts.repo, "Repo");
  const copied: string[] = [];
  const skipped: LinkResult["skipped"] = [];

  for (const cellId of orderCells(fs.readdirSync(outputsDir))) {
    const outputDir = path.join(outputsDir, cellId, "output");
    let outputStat: fs.Stats;
    try {
      outputStat = fs.statSync(outputDir);
    } catch {
      skipped.push({ path: cellId, reason: "no output directory" });
      continue;
    }
    if (!outputStat.isDirectory()) {
      skipped.push({ path: cellId, reason: "no output directory" });
      continue;
    }

    for (const candidate of walkOutput(outputDir)) {
      if (candidate.kind === "symlink") {
        skipped.push({ path: candidate.path, reason: "symlink" });
        continue;
      }
      if (candidate.kind === "other") {
        skipped.push({ path: candidate.path, reason: "not a regular file" });
        continue;
      }
      if (unsafePath(candidate.path, repo)) {
        skipped.push({ path: candidate.path, reason: "unsafe path" });
        continue;
      }
      const destination = path.join(repo, ...candidate.path.replaceAll("\\", "/").split("/"));
      if (!opts.force && existsAt(destination)) {
        skipped.push({ path: candidate.path, reason: "destination exists" });
        continue;
      }
      if (!opts.dryRun) {
        fs.mkdirSync(path.dirname(destination), { recursive: true });
        fs.copyFileSync(path.join(outputDir, candidate.path), destination);
      }
      copied.push(candidate.path);
    }
  }

  const command = opts.testCommand !== undefined && opts.testCommand.length > 0
    ? [...opts.testCommand]
    : ["npm", "test"];
  const tests = opts.dryRun
    ? { command: [], code: 0, stdout: "", stderr: "" }
    : runTests(repo, command);

  return { copied, skipped, tests };
}
