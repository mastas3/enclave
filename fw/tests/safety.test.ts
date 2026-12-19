import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { assertInsideRoot, validateRelativePath } from "../src/index.js";
import { fixture, source } from "./fixtures.js";

describe("validateRelativePath", () => {
  it.each([
    "../x", "/abs/x", "a/../b", "", "has space.txt", "a/\0b", "a\nname", ".", "./",
    "C:\\abs\\x", "C:relative", "\\\\server\\share", "..\\x", "a\\..\\b", "a/%2e%2e/b", "a:b",
  ])("rejects %j", (value) => {
    expect(validateRelativePath(value).ok).toBe(false);
  });

  it.each([
    ["src/types.ts", "src/types.ts"],
    ["a/b-c.d.ts", "a/b-c.d.ts"],
    ["./a//b/", "a/b"],
    ["src\\types.ts", "src/types.ts"],
    ["a_b/file...ts", "a_b/file...ts"],
  ])("normalizes %j", (value, normalized) => {
    expect(validateRelativePath(value)).toEqual({ ok: true, normalized });
  });
});

describe("assertInsideRoot", () => {
  it("accepts the root itself and an ordinary descendant", () => {
    const root = fixture();
    const file = source(root, "sub/file.txt");
    expect(assertInsideRoot(root, root)).toEqual({ ok: true, real: fs.realpathSync(root) });
    expect(assertInsideRoot(root, file)).toEqual({ ok: true, real: fs.realpathSync(file) });
  });

  it("allows symlinks whose targets remain inside the root", () => {
    const root = fixture();
    const file = source(root, "sub/file.txt");
    const link = path.join(root, "link.txt");
    fs.symlinkSync("sub/file.txt", link);
    expect(assertInsideRoot(root, link)).toEqual({ ok: true, real: fs.realpathSync(file) });
  });

  it("rejects outward file symlinks, directory symlinks, and sibling prefix paths", () => {
    const parent = fixture();
    const root = path.join(parent, "root");
    fs.mkdirSync(root);
    const outside = source(parent, "root-other/file.txt");
    const link = path.join(root, "link.txt");
    fs.symlinkSync(outside, link);
    fs.symlinkSync(path.dirname(outside), path.join(root, "dir"));
    for (const candidate of [link, path.join(root, "dir/file.txt"), outside]) {
      expect(assertInsideRoot(root, candidate).ok).toBe(false);
    }
  });

  it("rejects an intermediate escape even if a subsequent symlink returns inside", () => {
    const parent = fixture();
    const file = source(parent, "root/inside.txt");
    const root = path.dirname(file);
    const outside = path.join(parent, "outside");
    fs.mkdirSync(outside);
    fs.symlinkSync(root, path.join(outside, "back"));
    fs.symlinkSync(outside, path.join(root, "out"));
    expect(assertInsideRoot(root, path.join(root, "out/back/inside.txt")).ok).toBe(false);
  });

  it("supports a root that is itself an alias", () => {
    const parent = fixture();
    const file = source(parent, "real/file.txt");
    const root = path.join(parent, "alias");
    fs.symlinkSync(path.dirname(file), root);
    expect(assertInsideRoot(root, path.join(root, "file.txt"))).toEqual({ ok: true, real: fs.realpathSync(file) });
  });

  it("rejects an outward link target that ultimately links back inside", () => {
    const parent = fixture();
    const file = source(parent, "root/file.txt");
    const root = path.dirname(file);
    const outside = path.join(parent, "outside-link");
    const link = path.join(root, "link.txt");
    fs.symlinkSync(file, outside);
    fs.symlinkSync(outside, link);
    expect(fs.realpathSync(link)).toBe(fs.realpathSync(file));
    expect(assertInsideRoot(root, link).ok).toBe(false);
  });

  it("accepts a chain of symlinks contained inside the root", () => {
    const root = fixture();
    const file = source(root, "file.txt");
    fs.symlinkSync("file.txt", path.join(root, "second.txt"));
    fs.symlinkSync("second.txt", path.join(root, "first.txt"));
    expect(assertInsideRoot(root, path.join(root, "first.txt"))).toEqual({ ok: true, real: fs.realpathSync(file) });
  });

  it("returns errors for missing roots, missing files, dangling links, and cycles", () => {
    const root = fixture();
    const missing = path.join(root, "missing");
    const dangling = path.join(root, "dangling");
    const cycle = path.join(root, "cycle");
    fs.symlinkSync(missing, dangling);
    fs.symlinkSync(cycle, cycle);
    for (const candidate of [missing, dangling, cycle]) expect(assertInsideRoot(root, candidate).ok).toBe(false);
    expect(assertInsideRoot(missing, root).ok).toBe(false);
  });
});
