export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function hasCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}

export function isForbiddenEntry(name: string): boolean {
  const lower = name.toLowerCase();
  return lower === ".git" || lower === ".env" || lower.startsWith(".env.") ||
    lower.endsWith(".pem") || lower.endsWith(".key") || lower.includes("id_rsa");
}

import * as path from "node:path";

export function isForbiddenCopyPath(p: string): boolean {
  // For absolute paths, check only the portion relative to CWD so that
  // system-level directory components (e.g. ".enclave-sandbox" in a user's home)
  // are not mistakenly treated as forbidden.
  const check = path.isAbsolute(p) ? path.relative(process.cwd(), p) : p;
  return check.replaceAll("\\", "/").split("/").some((segment) =>
    (segment.startsWith(".") && segment !== "." && segment !== "..") || isForbiddenEntry(segment));
}
