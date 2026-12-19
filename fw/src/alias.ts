import { emailPattern, handlePattern } from "./identities.js";

export interface AliasResult {
  text: string;
  mapping: Record<string, string>;
  applied: Array<{ original: string; alias: string; index: number }>;
}

function letters(number: number): string {
  let result = "";
  for (let remaining = number + 1; remaining > 0; remaining = Math.floor((remaining - 1) / 26)) {
    result = String.fromCharCode(97 + (remaining - 1) % 26) + result;
  }
  return result;
}

function nextIndex(aliases: string[], prefix: string): number {
  let next = 0;
  for (const alias of aliases) {
    const suffix = new RegExp(`^${prefix}_([a-z]+)$`).exec(alias)?.[1];
    if (suffix) {
      let value = 0;
      for (const char of suffix) value = value * 26 + char.charCodeAt(0) - 96;
      if (Number.isSafeInteger(value)) next = Math.max(next, value);
    }
  }
  return next;
}

/** Pure, case-sensitive aliasing. Indices refer to the original input. */
export function aliasIdentities(text: string, mapping: Record<string, string> = {}): AliasResult {
  const updated = { ...mapping };
  const candidates: Array<{ original: string; index: number; prefix: "user" | "org" }> = [];
  for (const pattern of [emailPattern(), handlePattern()]) {
    for (const match of text.matchAll(pattern)) candidates.push({ original: match[0], index: match.index, prefix: "user" });
  }
  for (const original of Object.keys(mapping).filter(Boolean)) {
    const escaped = original.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const start = /^[\p{L}\p{N}_]/u.test(original) ? "(?<![\\p{L}\\p{N}_])" : "";
    const end = /[\p{L}\p{N}_]$/u.test(original) ? "(?![\\p{L}\\p{N}_])" : "";
    const pattern = new RegExp(start + escaped + end, "gu");
    for (const match of text.matchAll(pattern)) candidates.push({ original, index: match.index, prefix: "org" });
  }
  candidates.sort((a, b) => a.index - b.index || b.original.length - a.original.length || (a.prefix === b.prefix ? 0 : a.prefix === "user" ? -1 : 1));

  const aliases = Object.values(updated);
  const counters = { user: nextIndex(aliases, "user"), org: nextIndex(aliases, "org") };
  const applied: AliasResult["applied"] = [];
  const parts: string[] = [];
  let cursor = 0;
  for (const candidate of candidates) {
    if (candidate.index < cursor) continue;
    let alias = Object.hasOwn(updated, candidate.original) ? updated[candidate.original] : undefined;
    if (!alias) {
      alias = `${candidate.prefix}_${letters(counters[candidate.prefix]++)}`;
      Object.defineProperty(updated, candidate.original, { value: alias, enumerable: true, writable: true, configurable: true });
    }
    parts.push(text.slice(cursor, candidate.index), alias);
    applied.push({ original: candidate.original, alias, index: candidate.index });
    cursor = candidate.index + candidate.original.length;
  }
  parts.push(text.slice(cursor));
  return { text: parts.join(""), mapping: updated, applied };
}
