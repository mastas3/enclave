import * as fs from "node:fs";
import * as path from "node:path";
import { errorMessage, isForbiddenEntry } from "./internal.js";

export function validateCell(cellDir: string): { ok: boolean; problems: string[] } {
  const problems: string[] = [];
  try {
    const root = fs.lstatSync(cellDir);
    if (root.isSymbolicLink()) return { ok: false, problems: [`Symlink is forbidden: ${cellDir}`] };
    if (!root.isDirectory()) return { ok: false, problems: [`Cell is not a directory: ${cellDir}`] };
  } catch (error) {
    return { ok: false, problems: [`Cannot inspect cell directory ${cellDir}: ${errorMessage(error)}`] };
  }

  for (const [name, directory] of [["task.md", false], ["WORKER.md", false], ["output", true]] as const) {
    try {
      const entry = fs.lstatSync(path.join(cellDir, name));
      if (directory ? !entry.isDirectory() : !entry.isFile()) {
        problems.push(`Required ${directory ? "directory" : "file"} has the wrong type: ${name}`);
      }
    } catch (error) {
      problems.push(`Missing or unreadable required entry ${name}: ${errorMessage(error)}`);
    }
  }

  const walk = (directory: string, prefix: string): void => {
    let names: string[];
    try { names = fs.readdirSync(directory).sort(); }
    catch (error) { problems.push(`Cannot read directory ${prefix || "."}: ${errorMessage(error)}`); return; }
    for (const name of names) {
      const relative = prefix ? `${prefix}/${name}` : name;
      const absolute = path.join(directory, name);
      if (isForbiddenEntry(name)) problems.push(`Forbidden entry: ${relative}`);
      try {
        const entry = fs.lstatSync(absolute);
        if (entry.isSymbolicLink()) {
          problems.push(`Symlink is forbidden: ${relative}`);
        } else if (entry.isDirectory()) {
          walk(absolute, relative);
        } else if (entry.isFile()) {
          if (entry.size > 5 * 1024 * 1024) problems.push(`File exceeds 5 MB: ${relative} (${entry.size} bytes)`);
        } else {
          problems.push(`Unsupported filesystem entry: ${relative}`);
        }
      } catch (error) {
        problems.push(`Cannot inspect ${relative}: ${errorMessage(error)}`);
      }
    }
  };
  walk(cellDir, "");
  return { ok: problems.length === 0, problems };
}
