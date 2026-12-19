import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { link, LinkError } from "../src/link.js";
import { fixture, source } from "./fixtures.js";

const PASS = ["node", "-e", "process.exit(0)"];

describe("link", () => {
  it("copies regular files from every cell into the repo", async () => {
    const outputsDir = fixture();
    const repo = fixture();
    source(outputsDir, "cell-a/output/src/a.ts", "export const a = 1;\n");
    source(outputsDir, "cell-b/output/src/nested/b.ts", "export const b = 2;\n");

    const result = await link({ outputsDir, repo, testCommand: PASS });

    expect(result.copied).toEqual(["src/a.ts", "src/nested/b.ts"]);
    expect(result.skipped).toEqual([]);
    expect(fs.readFileSync(path.join(repo, "src/a.ts"), "utf8")).toBe("export const a = 1;\n");
    expect(fs.readFileSync(path.join(repo, "src/nested/b.ts"), "utf8")).toBe("export const b = 2;\n");
    expect(result.tests).toEqual({ command: PASS, code: 0, stdout: "", stderr: "" });
  });

  it("applies the wiring cell last", async () => {
    const outputsDir = fixture();
    const repo = fixture();
    source(outputsDir, "cell-z/output/shared.txt", "z\n");
    source(outputsDir, "cell-wiring/output/shared.txt", "wiring\n");

    const result = await link({ outputsDir, repo, testCommand: PASS, force: true });

    expect(result.copied).toEqual(["shared.txt", "shared.txt"]);
    expect(result.skipped).toEqual([]);
    expect(fs.readFileSync(path.join(repo, "shared.txt"), "utf8")).toBe("wiring\n");
  });

  it("rejects traversal paths without touching the repo", async () => {
    const outputsDir = fixture();
    const repo = fixture();
    source(outputsDir, "cell-a/output/src/..\\evil.txt", "evil\n");

    const result = await link({ outputsDir, repo, testCommand: PASS });

    expect(result.copied).toEqual([]);
    expect(result.skipped).toEqual([{ path: "src/..\\evil.txt", reason: "unsafe path" }]);
    expect(fs.readdirSync(repo)).toEqual([]);
  });

  it("skips symlinks but copies their regular siblings", async () => {
    const outputsDir = fixture();
    const repo = fixture();
    source(outputsDir, "cell-a/output/real.txt", "real\n");
    fs.symlinkSync("real.txt", path.join(outputsDir, "cell-a/output/link.txt"));

    const result = await link({ outputsDir, repo, testCommand: PASS });

    expect(result.copied).toEqual(["real.txt"]);
    expect(result.skipped).toEqual([{ path: "link.txt", reason: "symlink" }]);
    expect(fs.existsSync(path.join(repo, "link.txt"))).toBe(false);
    expect(fs.readFileSync(path.join(repo, "real.txt"), "utf8")).toBe("real\n");
  });

  it("skips existing destinations unless forced", async () => {
    const outputsDir = fixture();
    const repo = fixture();
    source(outputsDir, "cell-a/output/src/a.ts", "new\n");
    source(repo, "src/a.ts", "old\n");

    const skipped = await link({ outputsDir, repo, testCommand: PASS });
    expect(skipped.copied).toEqual([]);
    expect(skipped.skipped).toEqual([{ path: "src/a.ts", reason: "destination exists" }]);
    expect(fs.readFileSync(path.join(repo, "src/a.ts"), "utf8")).toBe("old\n");

    const forced = await link({ outputsDir, repo, testCommand: PASS, force: true });
    expect(forced.copied).toEqual(["src/a.ts"]);
    expect(forced.skipped).toEqual([]);
    expect(fs.readFileSync(path.join(repo, "src/a.ts"), "utf8")).toBe("new\n");
  });

  it("computes a dry run without writing or running tests", async () => {
    const outputsDir = fixture();
    const repo = fixture();
    source(outputsDir, "cell-a/output/src/a.ts", "a\n");

    const result = await link({
      outputsDir,
      repo,
      dryRun: true,
      testCommand: ["node", "-e", "require('node:fs').writeFileSync('ran.txt', 'x')"],
    });

    expect(result.copied).toEqual(["src/a.ts"]);
    expect(result.skipped).toEqual([]);
    expect(result.tests).toEqual({ command: [], code: 0, stdout: "", stderr: "" });
    expect(fs.readdirSync(repo)).toEqual([]);
  });

  it("skips cells that have no output directory", async () => {
    const outputsDir = fixture();
    const repo = fixture();
    source(outputsDir, "cell-empty/notes.txt", "notes\n");

    const result = await link({ outputsDir, repo, testCommand: PASS });

    expect(result.copied).toEqual([]);
    expect(result.skipped).toEqual([{ path: "cell-empty", reason: "no output directory" }]);
  });

  it("throws LinkError when the directories are missing or not directories", async () => {
    const outputsDir = fixture();
    const repo = fixture();
    const file = source(repo, "file.txt", "x\n");

    await expect(link({ outputsDir: path.join(outputsDir, "missing"), repo })).rejects.toBeInstanceOf(LinkError);
    await expect(link({ outputsDir, repo: path.join(repo, "missing") })).rejects.toBeInstanceOf(LinkError);
    await expect(link({ outputsDir, repo: file })).rejects.toBeInstanceOf(LinkError);
  });

  it("reports a failing test command with its exit code and stderr", async () => {
    const outputsDir = fixture();
    const repo = fixture();
    source(outputsDir, "cell-a/output/a.txt", "a\n");
    const command = ["node", "-e", "process.stderr.write('boom\\n'); process.exit(3)"];

    const result = await link({ outputsDir, repo, testCommand: command });

    expect(result.copied).toEqual(["a.txt"]);
    expect(result.tests.command).toEqual(command);
    expect(result.tests.code).toBe(3);
    expect(result.tests.stderr).toContain("boom");
  });
});
