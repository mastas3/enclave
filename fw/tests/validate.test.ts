import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { materialize, validateCell } from "../src/index.js";
import { fixture, source, spec } from "./fixtures.js";

describe("validateCell", () => {
  it("accepts a freshly materialized cell", async () => {
    const { cellDir } = await materialize(spec(), { root: fixture() });
    expect(validateCell(cellDir)).toEqual({ ok: true, problems: [] });
  });

  it("reports all planted symlinks and forbidden files without following symlinks", async () => {
    const root = fixture();
    const { cellDir } = await materialize(spec(), { root });
    const outside = source(root, "outside/.env");
    fs.symlinkSync(path.dirname(outside), path.join(cellDir, "context/outside"));
    fs.symlinkSync("nonexistent", path.join(cellDir, "output/dangling"));
    fs.symlinkSync(cellDir, path.join(cellDir, "output/cycle"));
    for (const name of [".env", "sub/cert.pem", "sub/my_id_rsa_backup", "secret.key", ".git/config"]) source(cellDir, name);
    const large = source(cellDir, "output/large.bin", "");
    fs.truncateSync(large, 5 * 1024 * 1024 + 1);
    const result = validateCell(cellDir);
    expect(result.ok).toBe(false);
    expect(result.problems.filter((problem) => problem.startsWith("Symlink"))).toHaveLength(3);
    expect(result.problems.filter((problem) => problem.startsWith("Forbidden"))).toHaveLength(5);
    expect(result.problems).toContainEqual(expect.stringContaining("File exceeds 5 MB: output/large.bin"));
    expect(result.problems).not.toContainEqual(expect.stringContaining("context/outside/.env"));
  });

  it("accepts exactly 5 MiB and flags one byte more anywhere in the cell", async () => {
    const { cellDir } = await materialize(spec(), { root: fixture() });
    const filename = source(cellDir, "context/limit.bin", "");
    fs.truncateSync(filename, 5 * 1024 * 1024);
    expect(validateCell(cellDir).ok).toBe(true);
    fs.truncateSync(filename, 5 * 1024 * 1024 + 1);
    expect(validateCell(cellDir).problems).toHaveLength(1);
  });

  it("reports every missing required entry", () => {
    const root = fixture();
    const result = validateCell(root);
    expect(result.ok).toBe(false);
    for (const name of ["task.md", "WORKER.md", "output"]) expect(result.problems).toContainEqual(expect.stringContaining(name));
  });

  it("reports required entries of the wrong type", () => {
    const root = fixture();
    fs.mkdirSync(path.join(root, "task.md"));
    fs.mkdirSync(path.join(root, "WORKER.md"));
    source(root, "output");
    expect(validateCell(root).problems).toHaveLength(3);
  });

  it("returns errors for a missing cell, a file, or a root symlink", () => {
    const root = fixture();
    const file = source(root, "file.txt");
    const alias = path.join(root, "alias");
    fs.symlinkSync(root, alias);
    for (const candidate of [path.join(root, "missing"), file, alias]) {
      expect(validateCell(candidate).ok).toBe(false);
    }
  });
});
