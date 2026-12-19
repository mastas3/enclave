import * as fs from "node:fs";
import * as path from "node:path";

export function validateRelativePath(p: string):
  | { ok: true; normalized: string }
  | { ok: false; error: string } {
  if (typeof p !== "string" || p.length === 0) {
    return { ok: false, error: "Path must be a non-empty string" };
  }
  if (p.includes("\0")) return { ok: false, error: "Path contains a NUL byte" };
  if (path.posix.isAbsolute(p) || path.win32.isAbsolute(p) || /^[A-Za-z]:/.test(p)) {
    return { ok: false, error: "Absolute and drive-relative paths are forbidden" };
  }
  // Treat both separator conventions identically on every host.
  const segments = p.replaceAll("\\", "/").split("/");
  if (segments.includes("..")) return { ok: false, error: "Parent traversal is forbidden" };
  if (segments.some((segment) => segment !== "" && !/^[A-Za-z0-9._-]+$/.test(segment))) {
    return { ok: false, error: "Path segments may contain only letters, digits, dots, underscores, and hyphens" };
  }
  const normalized = path.posix.normalize(segments.join("/")).replace(/\/$/, "");
  if (normalized === "." || normalized === "" || normalized.split("/").includes("..")) {
    return { ok: false, error: "Path must name a file or directory" };
  }
  return { ok: true, normalized };
}

function isWithin(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative === "" || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`));
}

export function assertInsideRoot(root: string, candidate: string):
  | { ok: true; real: string }
  | { ok: false; error: string } {
  try {
    const realRoot = fs.realpathSync(root);
    const real = fs.realpathSync(candidate);
    if (!isWithin(realRoot, real)) {
      return { ok: false, error: `Path escapes root: ${candidate}` };
    }
    // Check intermediate components too: an outward symlink followed by a
    // second symlink back into the root must not disguise an escape.
    const roots = [path.resolve(root), realRoot];
    const pending = [path.resolve(candidate)];
    const inspectedLinks = new Set<string>();
    while (pending.length > 0) {
      const absolute = pending.pop()!;
      const lexicalRoot = roots.find((base) => isWithin(base, absolute));
      if (lexicalRoot === undefined) continue;
      const relative = path.relative(lexicalRoot, absolute);
      let component = lexicalRoot;
      for (const segment of relative.split(path.sep).filter(Boolean)) {
        component = path.join(component, segment);
        if (!isWithin(realRoot, fs.realpathSync(component))) {
          return { ok: false, error: `Path component escapes root: ${component}` };
        }
        if (fs.lstatSync(component).isSymbolicLink() && !inspectedLinks.has(component)) {
          inspectedLinks.add(component);
          const parent = fs.realpathSync(path.dirname(component));
          const target = path.resolve(parent, fs.readlinkSync(component));
          // Inspect the link's immediate target, not just its ultimate realpath.
          // An outside target that links back inside still crosses the boundary.
          if (!roots.some((base) => isWithin(base, target))) {
            return { ok: false, error: `Symlink target escapes root: ${component}` };
          }
          pending.push(target);
        }
      }
    }
    return { ok: true, real };
  } catch (error) {
    return { ok: false, error: `Cannot resolve path: ${error instanceof Error ? error.message : String(error)}` };
  }
}
