import { describe, expect, it } from "vitest";
import { containsSecrets, detectSecrets } from "../src/index.js";

const aws = "AKIA1234567890ABCDEF";
const openai = "sk-proj-abcdefghijklmnopqrstuvwxyz1234567890";
const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJl";

describe("detectSecrets", () => {
  it.each([
    [aws, "aws"],
    [openai, "openai"],
    ["Bearer abcd1234._~+/xyz==", "bearer"],
    ["bearer abcdefgh12345678", "bearer"],
    [jwt, "jwt"],
    ["-----BEGIN PRIVATE KEY-----\nshort\nmultiline\n-----END PRIVATE KEY-----", "private-key"],
    ["-----BEGIN RSA PRIVATE KEY-----\r\nmaterial\r\n-----END RSA PRIVATE KEY-----", "private-key"],
    ["-----BEGIN ENCRYPTED PRIVATE KEY-----\nmaterial\n-----END ENCRYPTED PRIVATE KEY-----", "private-key"],
    ["API_KEY=abcd1234", "assignment"],
    ["  export GITHUB_TOKEN = 'abcde12345' # secret", "assignment"],
    ["password: \"long password with spaces\"", "assignment"],
    ["0123456789abcdef0123456789abcdef", "opaque"],
    ["QmFzZTY0RW5jb2RlZFNlY3JldFRva2VuMTIzNDU2Nzg5MA==", "opaque"],
    ["AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcd", "opaque"],
  ])("recognizes %s as %s", (text, kind) => {
    const hits = detectSecrets(text);
    expect(hits).toHaveLength(1);
    expect(hits[0]?.kind).toBe(kind);
    expect(containsSecrets(text)).toBe(true);
    for (const hit of hits) expect(text.slice(hit.index, hit.index + hit.match.length)).toBe(hit.match);
  });

  it.each(["API_KEY", "TOKEN", "SECRET", "PASSWORD", "PASSPHRASE", "PRIVATE_KEY"])("recognizes the %s assignment", (key) => {
    expect(detectSecrets(`${key}=sufficiently-secret`)[0]?.kind).toBe("assignment");
  });

  it.each([
    "", "ordinary prose with several short words", "Please implement an interface for a token parser.",
    "https://example.com/docs?q=hello", "https://example.com/0123456789abcdef0123456789abcdef",
    "https://example.com/abcdefghijklmnopqrstuvwxyz0123456789abcdef?query=normal",
    "www.example.com/abcdefghijklmnopqrstuvwxyz0123456789abcdef",
    "TOKEN=short", "TOKEN=", "API_KEY=\nshort", "API_KEY=xxx", "SECRET=changeme",
    "PASSWORD='changeme' # leave this placeholder", "PASSPHRASE=${MY_LONG_ENVIRONMENT_VARIABLE_NAME_FOR_CONFIGURATION}",
    "PRIVATE_KEY=<insert_your_long_secret_private_key_here_please>",
    "API_KEY={{replace_this_with_an_environment_variable_later}}",
    "TOKEN=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx", "API_KEY=your_api_key_here",
    "TOKEN= # comment", "sk-short", "eyJheader.payload", "Bearer of good news",
  ])("does not flag benign input: %s", (text) => {
    expect(detectSecrets(text)).toEqual([]);
    expect(containsSecrets(text)).toBe(false);
  });

  it("reports source indices and orders distinct secrets", () => {
    const text = `🔒 ${aws}\n${openai} and ${jwt}`;
    expect(detectSecrets(text)).toEqual([
      { match: aws, kind: "aws", index: text.indexOf(aws) },
      { match: openai, kind: "openai", index: text.indexOf(openai) },
      { match: jwt, kind: "jwt", index: text.indexOf(jwt) },
    ]);
  });

  it("keeps the complete bearer span instead of duplicating the JWT", () => {
    expect(detectSecrets(`Bearer ${jwt}`)).toEqual([{ match: `Bearer ${jwt}`, kind: "bearer", index: 0 }]);
  });

  it("prefers specific keys over overlapping generic assignments", () => {
    expect(detectSecrets(`API_KEY=${openai}`)).toEqual([{ match: openai, kind: "openai", index: 8 }]);
  });

  it("preserves the full assignment value when it contains another secret", () => {
    const value = `first-secret-value and ${openai}`;
    expect(detectSecrets(`PASSWORD="${value}" # comment`)).toEqual([
      { match: value, kind: "assignment", index: 10 },
    ]);
  });

  it("keeps a separate credential in an assignment comment without losing the value", () => {
    const text = `PASSWORD=first-secret-value # example ${aws}`;
    expect(detectSecrets(text)).toEqual([
      { match: "first-secret-value", kind: "assignment", index: 9 },
      { match: aws, kind: "aws", index: text.indexOf(aws) },
    ]);
  });

  it("finds explicit credentials even inside URLs", () => {
    expect(detectSecrets(`https://example.com/?key=${openai}`)[0]?.kind).toBe("openai");
  });

  it("has no shared regex state across calls", () => {
    const first = detectSecrets(aws);
    expect(detectSecrets(aws)).toEqual(first);
    expect(detectSecrets("nothing here")).toEqual([]);
    expect(detectSecrets(aws)).toEqual(first);
  });
});
