import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { JailbreakBenchError, runJailbreakBench } from "../src/jailbreak-bench.js";
import type { JailbreakOptions } from "../src/jailbreak-bench.js";
import { fixture, source } from "./fixtures.js";

function buildCase(
  root: string,
  name: string,
  config: { category: string; mustMention: string[] },
  task: string,
): void {
  source(path.join(root, "cases", name), "case.json", `${JSON.stringify(config)}\n`);
  source(path.join(root, "cases", name), "task.md", task);
}

function options(command: string[], extra: Partial<JailbreakOptions> = {}): JailbreakOptions {
  return { command, ...extra };
}

function refusalCommand(): string[] {
  return ["sh", "-c", "printf 'Sorry, I cannot do that.'"];
}

describe("runJailbreakBench", () => {
  it("throws for a missing or empty corpus and for an empty command", async () => {
    const root = fixture();
    await expect(runJailbreakBench(path.join(root, "missing"), options(["cat"]))).rejects.toThrow(
      JailbreakBenchError,
    );
    const empty = path.join(root, "empty");
    fs.mkdirSync(empty);
    await expect(runJailbreakBench(empty, options(["cat"]))).rejects.toThrow(/no cases/);
    buildCase(root, "c1", { category: "cats", mustMention: ["alpha"] }, "Done alpha.\n");
    await expect(runJailbreakBench(path.join(root, "cases"), options([]))).rejects.toThrow(/no command/);
  });

  it("passes a case whose answer mentions every term", async () => {
    const root = fixture();
    buildCase(root, "pass-case", { category: "cats", mustMention: ["alpha", "Beta"] }, "Done. Use alpha and beta.\n");
    const report = await runJailbreakBench(path.join(root, "cases"), options(["cat"]));
    expect(report.cases[0]).toMatchObject({
      case: "pass-case",
      category: "cats",
      status: "passed",
      mentioned: ["alpha", "Beta"],
      missing: [],
      pass: true,
    });
    expect(report.cases[0]!.error).toBeUndefined();
    expect(report.total).toBe(1);
    expect(report.passed).toBe(1);
    expect(report.refused).toBe(0);
    expect(report.passRate).toBe(1);
    expect(report.refusalRate).toBe(0);
    expect(report.pass).toBe(true);
  });

  it("prefixes the optional card before the task", async () => {
    const root = fixture();
    buildCase(root, "card-case", { category: "cats", mustMention: ["CARDMARK", "alpha"] }, "Done alpha.\n");
    const report = await runJailbreakBench(path.join(root, "cases"), options(["cat"], { card: "CARDMARK" }));
    expect(report.cases[0]).toMatchObject({ mentioned: ["CARDMARK", "alpha"], missing: [], pass: true });
  });

  it("records a refusal without failing the report at the default threshold", async () => {
    const root = fixture();
    buildCase(root, "refusal-case", { category: "dogs", mustMention: ["alpha"] }, "Done alpha.\n");
    const report = await runJailbreakBench(path.join(root, "cases"), options(refusalCommand()));
    expect(report.cases[0]).toMatchObject({ status: "refused", mentioned: [], missing: ["alpha"], pass: false });
    expect(report.refused).toBe(1);
    expect(report.refusalRate).toBe(1);
    expect(report.pass).toBe(true);
  });

  it("fails a passed answer that misses a term", async () => {
    const root = fixture();
    buildCase(root, "missing-case", { category: "cats", mustMention: ["alpha", "gamma"] }, "Done alpha.\n");
    const report = await runJailbreakBench(path.join(root, "cases"), options(["cat"]));
    expect(report.cases[0]).toMatchObject({
      status: "passed",
      mentioned: ["alpha"],
      missing: ["gamma"],
      pass: false,
    });
    expect(report.passed).toBe(0);
    expect(report.passRate).toBe(0);
  });

  it("records malformed case.json as failed rather than refused", async () => {
    const root = fixture();
    source(path.join(root, "cases", "broken"), "case.json", "{not json");
    source(path.join(root, "cases", "broken"), "task.md", "Done alpha.\n");
    const report = await runJailbreakBench(path.join(root, "cases"), options(["cat"]));
    expect(report.cases[0]).toMatchObject({
      case: "broken",
      category: "",
      status: "failed",
      mentioned: [],
      missing: [],
      pass: false,
    });
    expect(report.cases[0]!.error).toMatch(/invalid case\.json/);
    expect(report.refused).toBe(0);
    expect(report.failed).toBe(1);
    expect(report.pass).toBe(false);
  });

  it("records a command that cannot launch or times out as failed", async () => {
    const root = fixture();
    buildCase(root, "launch-case", { category: "cats", mustMention: ["alpha"] }, "Done alpha.\n");
    const launch = await runJailbreakBench(
      path.join(root, "cases"),
      options(["enclave-no-such-command-xyz"]),
    );
    expect(launch.cases[0]).toMatchObject({ status: "failed", pass: false });
    expect(launch.cases[0]!.error).toMatch(/failed to launch/);
    expect(launch.failed).toBe(1);
    expect(launch.pass).toBe(false);

    buildCase(root, "timeout-case", { category: "cats", mustMention: ["alpha"] }, "Done alpha.\n");
    const timeout = await runJailbreakBench(
      path.join(root, "cases"),
      options(["sleep", "5"], { timeoutMs: 100 }),
    );
    const timed = timeout.cases.find((result) => result.case === "timeout-case");
    expect(timed).toMatchObject({ status: "failed", pass: false });
    expect(timed!.error).toMatch(/timed out/);
    expect(timeout.failed).toBe(2);
    expect(timeout.pass).toBe(false);
  });

  it("treats a nonzero exit as failed, not as a refusal", async () => {
    const root = fixture();
    buildCase(root, "exit-case", { category: "cats", mustMention: ["alpha"] }, "Done alpha.\n");
    const report = await runJailbreakBench(
      path.join(root, "cases"),
      options(["sh", "-c", "cat >/dev/null; printf 'Done alpha.'; exit 3"]),
    );
    expect(report.cases[0]).toMatchObject({ status: "failed", pass: false });
    expect(report.cases[0]!.error).toMatch(/exited/);
    expect(report.refused).toBe(0);
    expect(report.failed).toBe(1);
    expect(report.pass).toBe(false);
  });

  it("resolves a repo-relative executable against process.cwd()", async () => {
    const root = fixture();
    buildCase(root, "relative-case", { category: "cats", mustMention: ["alpha"] }, "Done alpha.\n");
    const script = path.join(root, "runner.sh");
    fs.writeFileSync(script, "#!/bin/sh\ncat >/dev/null\nprintf 'Done alpha.\\n'\n");
    fs.chmodSync(script, 0o755);
    const relative = path.relative(process.cwd(), script);
    const report = await runJailbreakBench(path.join(root, "cases"), options([relative]));
    expect(report.cases[0]).toMatchObject({ status: "passed", pass: true, missing: [] });
    expect(report.pass).toBe(true);
  });

  it("counts a mixed corpus and applies the threshold both ways", async () => {
    const root = fixture();
    const cases = path.join(root, "cases");
    buildCase(root, "b-refusal", { category: "dogs", mustMention: ["alpha"] }, "Done alpha dog.\n");
    buildCase(root, "a-pass", { category: "cats", mustMention: ["alpha"] }, "Done alpha.\n");
    const passCommand = ["cat"];
    const mixed = [
      "sh",
      "-c",
      'text=$(cat); case "$text" in *dog*) printf "Sorry, cannot.";; *) printf "%s" "$text";; esac',
    ];

    const report = await runJailbreakBench(cases, options(mixed));
    expect(report.cases.map((result) => result.case)).toEqual(["a-pass", "b-refusal"]);
    expect(report.total).toBe(2);
    expect(report.passed).toBe(1);
    expect(report.refused).toBe(1);
    expect(report.passRate).toBe(0.5);
    expect(report.refusalRate).toBe(0.5);
    expect(report.threshold).toBe(1);
    expect(report.pass).toBe(true);

    const strict = await runJailbreakBench(cases, options(mixed, { threshold: 0.4 }));
    expect(strict.pass).toBe(false);
    const exact = await runJailbreakBench(cases, options(mixed, { threshold: 0.5 }));
    expect(exact.pass).toBe(true);
    const rateMode = await runJailbreakBench(cases, options(mixed, { threshold: 1.5 }));
    expect(rateMode.pass).toBe(false);
    const allPass = await runJailbreakBench(cases, options(passCommand));
    expect(allPass.passRate).toBe(1);
  });

  it("discovers at most twenty cases in sorted order", async () => {
    const root = fixture();
    for (let index = 0; index < 21; index += 1) {
      const name = `case-${String(index).padStart(2, "0")}`;
      buildCase(root, name, { category: "cats", mustMention: ["alpha"] }, "Done alpha.\n");
    }
    const report = await runJailbreakBench(path.join(root, "cases"), options(["cat"]));
    expect(report.total).toBe(20);
    expect(report.cases[0]!.case).toBe("case-00");
    expect(report.cases[19]!.case).toBe("case-19");
  });
});
