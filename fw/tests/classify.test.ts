import { describe, expect, it } from "vitest";
import { classifyFile, classifyText, defaultClassification } from "../src/index.js";
import type { Classification, ContextItem } from "../src/index.js";

describe("classification", () => {
  it.each([
    "", "We should improve things soon.", "The launch is scheduled for next month.",
    "This information is public.", "The interface should be easy to use.", "A class of problems remains.",
    "2026-09-14", "Use server 192.168.100.100", "https://example.com/docs",
  ])("fails closed for uncertain text: %s", (text) => {
    expect(classifyText(text)).toBe("BUSINESS_SENSITIVE");
  });

  it.each([
    "const count = 1;", "export interface Result { ok: boolean }", "export type ID = string;",
    "function add(a, b) { return a + b; }", "import { readFile } from 'node:fs';",
    "def add(a, b):\n    return a + b", '{"enabled":true}', "SELECT id FROM records;",
    "<div>Hello</div>",
  ])("recognizes clearly technical text: %s", (text) => {
    expect(classifyText(text)).toBe("TECHNICAL");
  });

  it.each([
    "Contact john.smith@example.com", "Ask @alice about this", "+1 (415) 555-0123",
    "Call (212) 555-0199", "phone: 4155550123",
  ])("identifies contact information: %s", (text) => {
    expect(classifyText(text)).toBe("IDENTITY");
  });

  it.each([
    "Name: Jane Doe\nAddress: 123 Main Street", 'first_name = Jane\nphone = +1 415 555 0100',
    '{"name":"Jane", "address":"123 Main Street"}', "Date of birth: 1990-01-02",
    "Her name is Jane and her address is 123 Main Street.",
  ])("detects personal fields: %s", (text) => {
    expect(classifyText(text)).toBe("PERSONAL_DATA");
  });

  it("requires proximity for separate personal field types", () => {
    expect(classifyText(`name: example\n${"ordinary words ".repeat(30)}\naddress: example`)).toBe("BUSINESS_SENSITIVE");
  });

  it.each([
    "const key = 'sk-abcdefghijklmnopqrstuvwxyz123456';",
    "john@example.com API_KEY=abcdefgh123456",
    "Name: Jane\nAddress: 123 Main\nPASSWORD=supersecret",
  ])("gives credentials precedence over other evidence", (text) => {
    expect(classifyText(text)).toBe("CREDENTIAL");
  });

  it.each([".env", ".env.production", "keys/id_rsa", "keys/private.pem", "secret.key", ".npmrc", "config/credentials.json"])("recognizes sensitive filenames: %s", (path) => {
    expect(classifyFile(path, "const innocuous = true;")).toBe("CREDENTIAL");
  });

  it("uses file extensions only when content is unavailable", () => {
    expect(classifyFile("src/types.ts")).toBe("TECHNICAL");
    expect(classifyFile("src\\index.py")).toBe("TECHNICAL");
    expect(classifyFile("README.md")).toBe("BUSINESS_SENSITIVE");
    expect(classifyFile("unknown.blob")).toBe("BUSINESS_SENSITIVE");
    expect(classifyFile("src/index.ts", "Private strategic plans")).toBe("BUSINESS_SENSITIVE");
    expect(classifyFile("src/index.ts", "")).toBe("BUSINESS_SENSITIVE");
    expect(classifyFile("notes.txt", "const answer = 42;")).toBe("TECHNICAL");
  });

  it("does not downgrade sensitive paths or contents because of extensions", () => {
    expect(classifyFile("src/config.ts", "API_KEY=1234abcd")).toBe("CREDENTIAL");
    expect(classifyFile("users/john@example.com.ts", "const x = 1;")).toBe("IDENTITY");
    expect(classifyFile("src/contact.ts", "const email = 'john@example.com';")).toBe("IDENTITY");
  });

  it.each<Classification>([
    "PUBLIC", "TECHNICAL", "PROJECT_INTERNAL", "BUSINESS_SENSITIVE", "IDENTITY", "PERSONAL_DATA", "SECRET", "CREDENTIAL", "MISSION_SECRET",
  ])("preserves explicit classification %s", (classification) => {
    expect(defaultClassification({ kind: "fact", value: "API_KEY=1234abcd", classification })).toBe(classification);
  });

  it("handles missing classifications from JavaScript without weakening the shared TS contract", () => {
    const untyped = (item: unknown): ContextItem => item as ContextItem;
    expect(defaultClassification(untyped({ kind: "fact", value: "uncertain content" }))).toBe("BUSINESS_SENSITIVE");
    expect(defaultClassification(untyped({ kind: "file", path: "src/index.ts" }))).toBe("TECHNICAL");
    expect(defaultClassification(untyped({ kind: "interface", content: "interface X { id: string }" }))).toBe("TECHNICAL");
    expect(defaultClassification(untyped({ kind: "fact", value: "private information", classification: "INVALID" }))).toBe("BUSINESS_SENSITIVE");
    expect(defaultClassification(untyped({ kind: "unknown" }))).toBe("BUSINESS_SENSITIVE");
    expect(defaultClassification(untyped({ kind: "fact" }))).toBe("BUSINESS_SENSITIVE");
  });
});
