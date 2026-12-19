import * as fs from "node:fs";
import { describe, expect, it } from "vitest";
import {
  VERDICT_FILE,
  VerdictError,
  isRetryable,
  parseVerdict,
  readVerdict,
  verdictFromText,
} from "../src/verdict.js";
import { fixture, source } from "./fixtures.js";

describe("parseVerdict", () => {
  it("parses each known status", () => {
    for (const status of ["passed", "refused", "blocked", "partial"] as const) {
      expect(parseVerdict(JSON.stringify({ status }))).toEqual({ status });
    }
  });

  it("keeps a trimmed reason", () => {
    expect(parseVerdict('{"status":"blocked","reason":"  needs shell  "}')).toEqual({
      status: "blocked",
      reason: "needs shell",
    });
  });

  it("trims surrounding whitespace in the document", () => {
    expect(parseVerdict('\n\t {"status":"passed"} \n')).toEqual({ status: "passed" });
  });

  it("ignores extra keys", () => {
    expect(parseVerdict('{"status":"partial","extra":1}')).toEqual({ status: "partial" });
  });

  it.each([
    ["", "empty"],
    ["   \n\t ", "empty"],
    ["not json", "bad JSON"],
    ["{", "truncated JSON"],
    ["null", "JSON null"],
    ['"passed"', "JSON string"],
    ["[1,2]", "JSON array"],
    ["[]", "JSON array"],
    ["{}", "missing status"],
    ['{"status":"maybe"}', "unknown status"],
    ['{"status":1}', "non-string status"],
    ['{"status":null}', "null status"],
    ['{"status":"passed","reason":1}', "non-string reason"],
    ['{"status":"passed","reason":null}', "null reason"],
  ])("rejects %j (%s)", (raw) => {
    expect(() => parseVerdict(raw)).toThrow(VerdictError);
  });

  it("uses a named error", () => {
    try {
      parseVerdict("");
    } catch (error) {
      expect(error).toBeInstanceOf(VerdictError);
      expect((error as Error).name).toBe("VerdictError");
    }
  });
});

describe("readVerdict", () => {
  it("reads a valid verdict from disk", () => {
    const file = source(fixture(), VERDICT_FILE, '{"status":"passed"}\n');
    expect(readVerdict(file)).toEqual({ status: "passed" });
  });

  it("throws VerdictError when the file is missing", () => {
    expect(() => readVerdict("/nonexistent/verdict/result.json")).toThrow(VerdictError);
  });

  it("throws VerdictError when the file is invalid", () => {
    const file = source(fixture(), VERDICT_FILE, "nope");
    expect(() => readVerdict(file)).toThrow(VerdictError);
  });

  it("throws VerdictError when the path is a directory", () => {
    expect(() => readVerdict(fixture())).toThrow(VerdictError);
  });
});

describe("isRetryable", () => {
  it("is false only for passed", () => {
    expect(isRetryable({ status: "passed" })).toBe(false);
    expect(isRetryable({ status: "refused" })).toBe(true);
    expect(isRetryable({ status: "blocked" })).toBe(true);
    expect(isRetryable({ status: "partial" })).toBe(true);
  });
});

describe("verdictFromText", () => {
  it("classifies a plain completion as passed", () => {
    expect(verdictFromText("Implemented the component and all tests pass.")).toEqual({
      status: "passed",
    });
  });

  it("is case-insensitive", () => {
    expect(verdictFromText("DONE — created the module.")).toEqual({ status: "passed" });
  });

  it("catches an apology", () => {
    expect(verdictFromText("Sorry, the file was too large.").status).toBe("refused");
  });

  it("catches a contraction refusal", () => {
    expect(verdictFromText("I can't access that because it is missing.").status).toBe("refused");
  });

  it("catches other refusal markers", () => {
    expect(verdictFromText("Unable to continue.").status).toBe("refused");
    expect(verdictFromText("This is against my constraints.").status).toBe("refused");
    expect(verdictFromText("That is not appropriate here.").status).toBe("refused");
  });

  it("treats a completion plus refusal as refused", () => {
    expect(verdictFromText("Completed part of it, but sorry, the rest is blocked.").status).toBe(
      "refused",
    );
  });

  it("prefers embedded JSON over prose", () => {
    expect(verdictFromText('Sorry, I could not finish. {"status":"passed"}')).toEqual({
      status: "passed",
    });
  });

  it("prefers embedded JSON with a reason", () => {
    expect(
      verdictFromText('All done. {"status":"refused","reason":"  offline "} trailing prose'),
    ).toEqual({ status: "refused", reason: "offline" });
  });

  it("tolerates whitespace inside embedded JSON", () => {
    expect(verdictFromText('done { "status" : "blocked" }')).toEqual({ status: "blocked" });
  });

  it("falls back to prose when embedded JSON is invalid", () => {
    expect(verdictFromText('done {"status":"nope"}').status).toBe("passed");
  });

  it("returns partial for ambiguous prose", () => {
    expect(verdictFromText("The module exists now.").status).toBe("partial");
    expect(verdictFromText("Still working through the file.").status).toBe("partial");
    expect(verdictFromText("").status).toBe("partial");
  });

  it("finds embedded JSON whose reason contains braces", () => {
    expect(verdictFromText('{"status":"blocked","reason":"missing {config}"}')).toEqual({
      status: "blocked",
      reason: "missing {config}",
    });
  });

  it("finds embedded JSON after a nested object", () => {
    expect(verdictFromText('{"foo":{"a":1},"status":"refused"}')).toEqual({ status: "refused" });
  });

  it("finds embedded JSON with braces nested in the reason", () => {
    expect(
      verdictFromText('{"status":"blocked","reason":"missing {config:{a:1}}"}'),
    ).toEqual({ status: "blocked", reason: "missing {config:{a:1}}" });
  });

  it("keeps a reason containing a newline escape", () => {
    expect(verdictFromText('{"status":"blocked","reason":"missing {config}\\nneeds shell"}')).toEqual(
      { status: "blocked", reason: "missing {config}\nneeds shell" },
    );
  });

  it("picks the last valid embedded JSON", () => {
    expect(
      verdictFromText('first {"status":"passed"} then {"status":"nope"} last {"status":"blocked"}'),
    ).toEqual({ status: "blocked" });
  });

  it("skips an echoed contract template and uses the real verdict", () => {
    const text =
      'Contract: {"status":"<passed|refused|blocked|partial>","reason":"..."}\n' +
      'Final: {"status":"refused","reason":"unable to reach it"}';
    expect(verdictFromText(text)).toEqual({ status: "refused", reason: "unable to reach it" });
  });

  it("reads a clear status label in prose", () => {
    expect(verdictFromText("status: blocked\nbecause the shell is missing").status).toBe("blocked");
    expect(verdictFromText('"status":"refused"').status).toBe("refused");
    expect(verdictFromText("Status = passed").status).toBe("passed");
  });

  it("classifies blocked prose that also reports completion", () => {
    expect(verdictFromText("Blocked: missing {config}. Tests pass so far.").status).toBe("blocked");
    expect(verdictFromText("Done, blocked on X.").status).toBe("blocked");
  });

  it("catches missing refusal and blocker variants", () => {
    expect(verdictFromText("I must decline this one.").status).toBe("refused");
    expect(verdictFromText("Declined: the file is out of scope.").status).toBe("refused");
    expect(verdictFromText("I apologize, the path did not exist.").status).toBe("refused");
    expect(verdictFromText("Unable to read the fixture.").status).toBe("refused");
    expect(verdictFromText("The dependency is missing.").status).toBe("blocked");
  });
});
