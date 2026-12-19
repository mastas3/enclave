import { emailPattern, handlePattern } from "./identities.js";
import { containsSecrets } from "./secrets.js";
import type { Classification, ContextItem } from "./types.js";

const classifications: ReadonlySet<string> = new Set([
  "PUBLIC", "TECHNICAL", "PROJECT_INTERNAL", "BUSINESS_SENSITIVE", "IDENTITY",
  "PERSONAL_DATA", "SECRET", "CREDENTIAL", "MISSION_SECRET",
]);

function hasPersonalFields(text: string): boolean {
  const pattern = /\b((?:(?:full|first|last)[ _-]?)?name|(?:(?:home|street|mailing)[ _-]?)?address|date[ _-]?of[ _-]?birth|birth(?:[ _-]?date)?|dob|phone(?:[ _-]?number)?)\b[ \t"']*(?:[:=]|\bis\b)/gi;
  const fields = [...text.matchAll(pattern)].map((match) => ({
    index: match.index,
    kind: /name/i.test(match[1]!) ? "name" : /address/i.test(match[1]!) ? "address" : /phone/i.test(match[1]!) ? "phone" : "birth",
  }));
  return fields.some((field, index) => field.kind === "birth" || fields.slice(index + 1).some((other) => other.index - field.index <= 200 && other.kind !== field.kind));
}

function hasPhone(text: string): boolean {
  return [...text.matchAll(/(?<![\w.+-])\+?\d[\d(). -]{5,}\d(?![\w.-])/g)].some((match) => {
    const value = match[0];
    const digits = value.replace(/\D/g, "");
    return digits.length >= 7 && digits.length <= 15
      && !/^\d{4}-\d{2}-\d{2}$/.test(value)
      && !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(value);
  });
}

function isCode(text: string): boolean {
  const trimmed = text.trim();
  // JSON containers are structured data; sensitive contents were checked first.
  if (/^[\[{]/.test(trimmed)) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (parsed !== null && typeof parsed === "object") return true;
    } catch { /* Other languages may still match below. */ }
  }
  return /(?:^|\n)[ \t]*(?:export[ \t]+(?:default[ \t]+)?)?(?:(?:const|let|var)[ \t]+[\w$]+(?:[ \t]*:[^=\n]+)?[ \t]*=|(?:async[ \t]+)?function[ \t]+[\w$]+[ \t]*\(|(?:interface|class|enum)[ \t]+[\w$]+[^\n{]*\{|type[ \t]+[\w$]+[ \t]*=|import[ \t]+.+[ \t]+from[ \t]+["']|(?:async[ \t]+)?def[ \t]+\w+\([^\n]*\)[ \t]*:|from[ \t]+[\w.]+[ \t]+import\b|#!\/|<\/?(?:html|div|script|body)\b)/m.test(text)
    || /\bSELECT\s+[\w*., ]+\s+FROM\s+\w+/i.test(text);
}

export function classifyText(text: string): Classification {
  if (containsSecrets(text)) return "CREDENTIAL";
  if (hasPersonalFields(text)) return "PERSONAL_DATA";
  if (emailPattern().test(text) || handlePattern().test(text) || hasPhone(text)) return "IDENTITY";
  return isCode(text) ? "TECHNICAL" : "BUSINESS_SENSITIVE";
}

export function classifyFile(path: string, content?: string): Classification {
  const normalized = path.replace(/\\/g, "/");
  const basename = normalized.split("/").at(-1) ?? "";
  if (/^(?:\.env(?:\..*)?|\.npmrc|\.netrc|credentials(?:\.[^.]+)?|id_(?:rsa|dsa|ecdsa|ed25519))$/i.test(basename)
    || /\.(?:pem|key|p12|pfx|keystore)$/i.test(basename)) return "CREDENTIAL";

  const pathClass = classifyText(path);
  const contentClass = content === undefined ? undefined : classifyText(content);
  for (const sensitive of ["CREDENTIAL", "PERSONAL_DATA", "IDENTITY"] as const) {
    if (pathClass === sensitive || contentClass === sensitive) return sensitive;
  }
  if (contentClass !== undefined) return contentClass;
  return /\.(?:[cm]?[jt]sx?|py|rs|go|java|c|h|cpp|hpp|cs|swift|kt|rb|php|sh|bash|zsh|sql|css|scss|html|json|ya?ml|toml|xml|vue|svelte)$/i.test(basename)
    || /^(?:Dockerfile|Makefile|CMakeLists\.txt)$/i.test(basename) ? "TECHNICAL" : "BUSINESS_SENSITIVE";
}

/** Explicit labels are authoritative. Missing/invalid labels at JS boundaries use heuristics. */
export function defaultClassification(item: ContextItem): Classification {
  if (classifications.has(item.classification)) return item.classification;
  switch (item.kind) {
    case "fact": return typeof item.value === "string" ? classifyText(item.value) : "BUSINESS_SENSITIVE";
    case "file": return typeof item.path === "string" ? classifyFile(item.path) : "BUSINESS_SENSITIVE";
    case "interface": return typeof item.content === "string" ? classifyText(item.content) : "BUSINESS_SENSITIVE";
    default: return "BUSINESS_SENSITIVE";
  }
}
