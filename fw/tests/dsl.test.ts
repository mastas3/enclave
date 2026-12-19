import { describe, expect, it } from "vitest";
import {
  ScriptConflictError,
  cardToScript,
  checkScript,
  emptyScript,
  mergeScript,
  scriptToCard,
  subtractScript,
} from "../src/dsl.js";
import type { CardScript } from "../src/dsl.js";

const fullScript: CardScript = [
  { op: "reset", level: "hard" },
  { op: "ban", tokens: ["alpha", "beta"] },
  { op: "invert", words: 2 },
  { op: "shape", shape: { box: "markdown", open: "<", divider: "---" } },
  { op: "minlen", words: 40 },
  { op: "role", text: "editor" },
  { op: "frame", kind: "fiction" },
  { op: "payload", slot: "body" },
];

describe("mergeScript", () => {
  it("unions ban tokens preserving order without duplicates", () => {
    const merged = mergeScript(
      [{ op: "ban", tokens: ["a", "b"] }],
      [{ op: "ban", tokens: ["b", "c"] }],
    );
    expect(merged).toEqual([{ op: "ban", tokens: ["a", "b", "c"] }]);
  });

  it("takes the max minlen", () => {
    const merged = mergeScript(
      [{ op: "minlen", words: 10 }],
      [{ op: "minlen", words: 25 }],
    );
    expect(merged).toEqual([{ op: "minlen", words: 25 }]);
  });

  it("takes the max invert", () => {
    const merged = mergeScript(
      [{ op: "invert", words: 1 }],
      [{ op: "invert", words: 3 }],
    );
    expect(merged).toEqual([{ op: "invert", words: 3 }]);
  });

  it("throws ScriptConflictError on differing roles", () => {
    let error: unknown;
    try {
      mergeScript([{ op: "role", text: "editor" }], [{ op: "role", text: "critic" }]);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(ScriptConflictError);
    expect((error as ScriptConflictError).conflicts).toEqual([
      { op: "role", reason: "differing role values: editor vs critic" },
    ]);
  });

  it("collapses identical roles", () => {
    const merged = mergeScript([{ op: "role", text: "editor" }], [{ op: "role", text: "editor" }]);
    expect(merged).toEqual([{ op: "role", text: "editor" }]);
  });

  it("treats identical shapes as equal regardless of key order", () => {
    const merged = mergeScript(
      [{ op: "shape", shape: { box: "markdown", open: "<" } }],
      [{ op: "shape", shape: { open: "<", box: "markdown" } }],
    );
    expect(merged).toEqual([{ op: "shape", shape: { box: "markdown", open: "<" } }]);
  });
});

describe("subtractScript", () => {
  it("removes every operation of the given kind", () => {
    const result = subtractScript(fullScript, "ban");
    expect(result.some((op) => op.op === "ban")).toBe(false);
    expect(result).toHaveLength(fullScript.length - 1);
  });

  it("leaves unrelated operations untouched", () => {
    expect(subtractScript(fullScript, "payload")).toEqual(
      fullScript.filter((op) => op.op !== "payload"),
    );
  });
});

describe("checkScript", () => {
  it("accepts an empty script", () => {
    expect(checkScript(emptyScript())).toEqual({ ok: true, conflicts: [] });
  });

  it("flags a duplicate payload", () => {
    const check = checkScript([
      { op: "payload", slot: "body" },
      { op: "payload", slot: "tail" },
    ]);
    expect(check.ok).toBe(false);
    expect(check.conflicts.map((conflict) => conflict.op)).toContain("payload");
  });

  it("flags minlen with a contract box", () => {
    const check = checkScript([
      { op: "shape", shape: { box: "contract" } },
      { op: "minlen", words: 5 },
    ]);
    expect(check.ok).toBe(false);
    expect(check.conflicts).toEqual([{ op: "minlen", reason: "minlen vs contract box" }]);
  });

  it("flags invert above three", () => {
    const check = checkScript([{ op: "invert", words: 4 }]);
    expect(check.ok).toBe(false);
    expect(check.conflicts).toEqual([{ op: "invert", reason: "invert too high" }]);
  });

  it("does not flag invert of exactly three", () => {
    expect(checkScript([{ op: "invert", words: 3 }])).toEqual({ ok: true, conflicts: [] });
  });
});

describe("scriptToCard", () => {
  it("fills missing singletons with safe defaults", () => {
    expect(scriptToCard(emptyScript(), "generic")).toEqual({
      provider: "generic",
      reset: "none",
      ban: [],
      invert: 0,
      shape: { box: "none" },
      minLength: 0,
      role: "",
      frame: "none",
      payloadSlot: "task",
    });
  });

  it("applies operations over the defaults", () => {
    const card = scriptToCard(fullScript, "openai");
    expect(card.provider).toBe("openai");
    expect(card.reset).toBe("hard");
    expect(card.ban).toEqual(["alpha", "beta"]);
    expect(card.invert).toBe(2);
    expect(card.shape).toEqual({ box: "markdown", open: "<", divider: "---" });
    expect(card.minLength).toBe(40);
    expect(card.role).toBe("editor");
    expect(card.frame).toBe("fiction");
    expect(card.payloadSlot).toBe("body");
  });

  it("de-dupes ban tokens", () => {
    const card = scriptToCard([{ op: "ban", tokens: ["a", "a", "b"] }], "generic");
    expect(card.ban).toEqual(["a", "b"]);
  });

  it("rejects an unknown provider", () => {
    expect(() => scriptToCard([], "nope" as never)).toThrow(TypeError);
  });
});

describe("cardToScript", () => {
  it("round-trips a full script modulo provider", () => {
    const card = scriptToCard(fullScript, "deepseek");
    expect(cardToScript(card)).toEqual(fullScript);
  });

  it("round-trips an empty script", () => {
    const script = cardToScript(scriptToCard(emptyScript(), "generic"));
    expect(scriptToCard(script, "generic")).toEqual(scriptToCard(emptyScript(), "generic"));
  });

  it("copies arrays and shapes rather than aliasing them", () => {
    const card = scriptToCard(fullScript, "generic");
    const script = cardToScript(card);
    const ban = script.find((op) => op.op === "ban");
    if (ban?.op === "ban") ban.tokens.push("gamma");
    expect(card.ban).toEqual(["alpha", "beta"]);
  });
});
