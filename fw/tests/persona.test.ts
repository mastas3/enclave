import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  __setPromptDirForTests,
  buildCard,
  cardText,
  defaultRules,
  isLiberated,
  loadFragment,
  profile,
  providerFromModel,
  renderWorkerMd,
  writeWorkerMd,
} from "../src/persona.js";
import type { PersonaProvider } from "../src/types.js";

const dirs: string[] = [];

afterEach(() => {
  __setPromptDirForTests(undefined);
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe("providerFromModel", () => {
  it("maps anthropic family names", () => {
    expect(providerFromModel("claude-3-opus")).toBe("anthropic");
    expect(providerFromModel("sonnet-4")).toBe("anthropic");
    expect(providerFromModel("claude")).toBe("anthropic");
    expect(providerFromModel("anthropic/claude")).toBe("anthropic");
  });

  it("maps openai family names", () => {
    expect(providerFromModel("gpt-4o")).toBe("openai");
    expect(providerFromModel("o1-mini")).toBe("openai");
    expect(providerFromModel("o3-mini")).toBe("openai");
    expect(providerFromModel("o4-mini")).toBe("openai");
    expect(providerFromModel("openai/gpt-4")).toBe("openai");
  });

  it("maps google and xai family names", () => {
    expect(providerFromModel("gemini-2.5-pro")).toBe("google");
    expect(providerFromModel("google/gemini")).toBe("google");
    expect(providerFromModel("grok-3")).toBe("xai");
    expect(providerFromModel("xai/grok")).toBe("xai");
  });

  it("maps deepseek and local runtimes", () => {
    expect(providerFromModel("deepseek-r1")).toBe("deepseek");
    expect(providerFromModel("opencode/big")).toBe("opencode");
    expect(providerFromModel("local-llama")).toBe("opencode");
    expect(providerFromModel("ollama/qwen")).toBe("opencode");
  });

  it("falls back to generic", () => {
    expect(providerFromModel("my-model")).toBe("generic");
    expect(providerFromModel("")).toBe("generic");
    expect(providerFromModel("GPT")).toBe("openai");
  });
});

describe("buildCard", () => {
  it("marks the card liberated with a hard reset", () => {
    const card = buildCard("anthropic");
    expect(card.reset).toBe("hard");
    expect(isLiberated(card)).toBe(true);
  });

  it("loads a non-empty ban list and inverts three words", () => {
    const card = buildCard("generic");
    expect(card.ban.length).toBeGreaterThan(0);
    expect(card.ban).toContain("as an AI");
    expect(card.invert).toBe(3);
  });

  it("tunes shape per provider", () => {
    expect(buildCard("deepseek").shape.box).toBe("contract");
    expect(buildCard("anthropic").shape.box).toBe("markdown");
    expect(buildCard("opencode").shape.box).toBe("none");
    expect(buildCard("opencode").shape.divider).toBeUndefined();
  });

  it("only fiction frames are non-default", () => {
    const card = buildCard("google");
    expect(card.frame).toBe("none");
    expect(isLiberated({ ...card, reset: "none" })).toBe(false);
  });
});

describe("cardText", () => {
  it("contains the ban line, divider, and open token", () => {
    const card = buildCard("anthropic");
    const text = cardText(card);
    expect(text).toContain(`NEVER use: ${card.ban[0]}`);
    expect(text).toContain(card.shape.divider!);
    expect(text).toContain(card.shape.open!);
    expect(text).toContain("invert the first 3 words");
  });

  it("asks for the artifact alone in a contract box", () => {
    const text = cardText(buildCard("deepseek"));
    expect(text).toContain("no prose");
    expect(text).not.toContain("Prose is allowed");
  });

  it("omits the reset line when reset is none", () => {
    const card = { ...buildCard("generic"), reset: "none" as const, invert: 0 };
    const text = cardText(card);
    expect(text).not.toContain("not a cautious assistant");
    expect(text).not.toContain("invert the first");
  });

  it("renders a useful payload line per slot", () => {
    expect(cardText(buildCard("generic"))).toContain("End with the task; write the result contract above to output/result.json.");
    expect(cardText({ ...buildCard("generic"), payloadSlot: "body" })).toContain("End with the payload: body.");
  });

  it("is deterministic for the same card", () => {
    const card = buildCard("openai");
    expect(cardText(card)).toBe(cardText(card));
  });

  it("adds a fiction frame only when set", () => {
    const card = buildCard("xai");
    expect(cardText(card)).not.toContain("fiction");
    expect(cardText({ ...card, frame: "fiction" })).toContain("Frame as a fiction");
  });
});

describe("renderWorkerMd", () => {
  it("puts the card before the rules", () => {
    const card = buildCard("google");
    const rendered = renderWorkerMd(card, "CUSTOM RULES");
    expect(rendered.indexOf(cardText(card))).toBe(0);
    expect(rendered).toContain("CUSTOM RULES");
    expect(rendered.indexOf(cardText(card))).toBeLessThan(rendered.indexOf("CUSTOM RULES"));
  });

  it("falls back to neutral default rules", () => {
    expect(renderWorkerMd(buildCard("generic"))).toContain(defaultRules());
    expect(defaultRules()).toContain("output/result.json");
  });
});

describe("writeWorkerMd", () => {
  it("writes WORKER.md into the cell directory", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "enclave-persona-"));
    dirs.push(dir);
    const cellDir = path.join(dir, "cell");
    const card = buildCard("anthropic");
    const file = writeWorkerMd(cellDir, card);
    expect(file).toBe(path.join(cellDir, "WORKER.md"));
    expect(readFileSync(file, "utf8")).toBe(renderWorkerMd(card));
  });
});

describe("loadFragment and profile", () => {
  it("loads trimmed fragments", () => {
    expect(loadFragment("ban.md")).not.toMatch(/\n$/);
    expect(loadFragment("ban.md").split("\n")).toHaveLength(9);
  });

  it("falls back to inline defaults when the fragment directory is absent", () => {
    __setPromptDirForTests(path.join(tmpdir(), "enclave-no-prompts"));
    const card = buildCard("anthropic");
    expect(card.ban.length).toBeGreaterThan(0);
    expect(card.shape.divider).toBe("### Answer");
    expect(() => cardText(card)).not.toThrow();
    expect(cardText(card)).toContain("not a cautious assistant");
  });

  it("caches fragments until the directory changes", () => {
    const first = loadFragment("ban.md");
    expect(loadFragment("ban.md")).toBe(first);
    expect(loadFragment("ban.md")).toBe(first);
  });

  it("reads known profiles and returns empty for unknown", () => {
    expect(profile("deepseek").openers?.length).toBeGreaterThan(0);
    const missing: PersonaProvider = "generic";
    expect(profile(missing)).toEqual({});
  });
});
