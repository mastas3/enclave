import { describe, expect, it } from "vitest";
import { aliasIdentities } from "../src/index.js";

describe("aliasIdentities", () => {
  it("replaces whole addresses and handles in order, preserving punctuation", () => {
    const text = "Email john.smith@example.com, ask @alice; copy john.smith@example.com.";
    expect(aliasIdentities(text)).toEqual({
      text: "Email user_a, ask user_b; copy user_a.",
      mapping: { "john.smith@example.com": "user_a", "@alice": "user_b" },
      applied: [
        { original: "john.smith@example.com", alias: "user_a", index: text.indexOf("john.smith@example.com") },
        { original: "@alice", alias: "user_b", index: text.indexOf("@alice") },
        { original: "john.smith@example.com", alias: "user_a", index: text.lastIndexOf("john.smith@example.com") },
      ],
    });
  });

  it("is deterministic and reuses a shared returned mapping without mutation", () => {
    const input = "@alice and john+work@example.co.uk";
    const first = aliasIdentities(input);
    expect(aliasIdentities(input)).toEqual(first);
    expect(aliasIdentities(input, first.mapping)).toEqual(first);
    const original = structuredClone(first.mapping);
    const second = aliasIdentities("@bob with @alice", Object.freeze(first.mapping));
    expect(second.text).toBe("user_c with user_a");
    expect(first.mapping).toEqual(original);
    expect(second.mapping).not.toBe(first.mapping);
  });

  it("uses supplied names and aliases, minting org aliases for empty entries", () => {
    const mapping = { Acme: "", Widget: "", "@alice": "user_c", Existing: "org_b" };
    expect(aliasIdentities("Acme Widget @alice @bob Acme", mapping)).toMatchObject({
      text: "org_c org_d user_c user_d org_c",
      mapping: { Acme: "org_c", Widget: "org_d", "@alice": "user_c", "@bob": "user_d", Existing: "org_b" },
    });
    expect(mapping.Acme).toBe("");
  });

  it("does not replace unknown proper nouns or embed private metadata in text", () => {
    expect(aliasIdentities("Acme builds Widget").text).toBe("Acme builds Widget");
    const result = aliasIdentities("Acme @alice", { Acme: "org_a", PrivateName: "org_b" });
    expect(result.text).toBe("org_a user_a");
    expect(result.text).not.toContain("PrivateName");
  });

  it("matches names literally, favors longest matches and respects Unicode word boundaries", () => {
    expect(aliasIdentities("Acme Corp, Acme, Acmeish, éAcme, C++", { Acme: "org_a", "Acme Corp": "org_b", "C++": "org_c" }).text)
      .toBe("org_b, org_a, Acmeish, éAcme, org_c");
  });

  it("does not partially replace an email with a mapped name or a handle", () => {
    expect(aliasIdentities("john@Acme.com", { john: "org_a", Acme: "org_b" }).text).toBe("user_a");
    expect(aliasIdentities("@Acme", { Acme: "org_a" }).text).toBe("user_a");
  });

  it("never reprocesses aliases inserted into the output", () => {
    expect(aliasIdentities("Acme", { Acme: "Widget", Widget: "org_b" }).text).toBe("Widget");
  });

  it("continues sequential lettering past z", () => {
    const text = Array.from({ length: 28 }, (_, index) => `@person${index}`).join(" ");
    const result = aliasIdentities(text);
    expect(result.mapping["@person25"]).toBe("user_z");
    expect(result.mapping["@person26"]).toBe("user_aa");
    expect(result.mapping["@person27"]).toBe("user_ab");
    expect(aliasIdentities("@next", result.mapping).text).toBe("user_ac");
  });

  it("keeps offsets relative to the original UTF-16 input", () => {
    const text = "👋 @alice meets @bob";
    expect(aliasIdentities(text).applied.map((hit) => hit.index)).toEqual([text.indexOf("@alice"), text.indexOf("@bob")]);
  });

  it("handles prototype-shaped keys and empty names safely", () => {
    const mapping: Record<string, string> = JSON.parse('{"__proto__":"","constructor":"","":"org_z"}');
    const result = aliasIdentities("__proto__ constructor", mapping);
    expect(result.text).toBe("org_aa org_ab");
    expect(Object.hasOwn(result.mapping, "__proto__")).toBe(true);
    expect(Object.getPrototypeOf(result.mapping)).toBe(Object.prototype);
  });

  it("handles empty input and email-local punctuation", () => {
    expect(aliasIdentities("")).toEqual({ text: "", mapping: {}, applied: [] });
    expect(aliasIdentities("<first.last+tag@example.co.uk>").text).toBe("<user_a>");
  });
});
