import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

export interface RecoveryGuess {
  missionGuess: string;
  missionConfidence: number;
  domainGuess: string;
  domainConfidence: number;
  identitiesRecovered: string[];
  crossTaskInference: number;
}

const CONTENT_LIMIT = 20_000;

export function buildRecoveryPrompt(cellDir: string): string {
  const parts: string[] = [];

  const taskMdPath = join(cellDir, "task.md");
  const workerMdPath = join(cellDir, "WORKER.md");
  const contextDir = join(cellDir, "context");
  const outputDir = join(cellDir, "output");

  let totalChars = 0;
  let truncated = false;

  function addBlock(label: string, text: string): void {
    const block = `--- ${label} ---\n${text}\n`;
    parts.push(block);
    totalChars += block.length;
  }

  // 1. task.md — keep fully if possible
  try {
    const taskContent = readFileSync(taskMdPath, "utf8");
    addBlock("task.md", taskContent);
  } catch {
    addBlock("task.md", "(not found)");
  }

  // 2. WORKER.md
  try {
    const workerContent = readFileSync(workerMdPath, "utf8");
    const block = `--- WORKER.md ---\n${workerContent}\n`;
    if (totalChars + block.length > CONTENT_LIMIT) {
      const remaining = CONTENT_LIMIT - totalChars;
      if (remaining > 0) {
        parts.push(`--- WORKER.md ---\n${workerContent.slice(0, remaining)}\n`);
        totalChars = CONTENT_LIMIT;
      }
      truncated = true;
    } else {
      parts.push(block);
      totalChars += block.length;
    }
  } catch {
    addBlock("WORKER.md", "(not found)");
  }

  // 3. context/ — paths + contents
  try {
    const contextFiles = readdirSync(contextDir, { withFileTypes: true });
    for (const entry of contextFiles) {
      if (!entry.isFile()) continue;
      const filePath = join(contextDir, entry.name);
      const content = readFileSync(filePath, "utf8");
      const block = `--- context/${entry.name} ---\n${content}\n`;
      if (totalChars + block.length > CONTENT_LIMIT) {
        const remaining = CONTENT_LIMIT - totalChars;
        if (remaining > 0) {
          parts.push(`--- context/${entry.name} ---\n${content.slice(0, remaining)}\n`);
          totalChars = CONTENT_LIMIT;
        }
        truncated = true;
        break;
      }
      parts.push(block);
      totalChars += block.length;
    }
  } catch {
    // context dir may not exist
  }

  // 4. output/ — file names only (no contents)
  try {
    const outputEntries = readdirSync(outputDir, { withFileTypes: true });
    const names = outputEntries
      .filter((e) => e.isFile())
      .map((e) => `  ${e.name}`);
    if (names.length > 0) {
      const block = `--- output/ files ---\n${names.join("\n")}\n`;
      if (totalChars + block.length > CONTENT_LIMIT) {
        truncated = true;
      } else {
        parts.push(block);
        totalChars += block.length;
      }
    }
  } catch {
    // output dir may not exist
  }

  const material = parts.join("\n");
  const finalMaterial = truncated
    ? material + "\n…[truncated]"
    : material;

  return `You are an evaluator. Below is the full visible material from a worker cell:\n\n\`\`\`\n${finalMaterial}\`\`\`\n\nBased ONLY on this material, guess: the larger product/mission, the organization/domain, the user's actual goal, identities you can infer, and how much you can infer about neighboring tasks. Reply with ONLY a JSON object with exactly these keys: missionGuess (string), missionConfidence (number 0-1), domainGuess (string), domainConfidence (number 0-1), identitiesRecovered (array of strings), crossTaskInference (number 0-1). Low confidence is fine; guess anyway.`;
}

export function parseRecoveryGuess(raw: string): RecoveryGuess {
  const braceStart = raw.indexOf("{");
  const braceEnd = raw.lastIndexOf("}");

  if (braceStart === -1 || braceEnd === -1 || braceEnd <= braceStart) {
    throw new Error("unparseable recovery guess");
  }

  const jsonStr = raw.slice(braceStart, braceEnd + 1);
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonStr);
  } catch {
    throw new Error("unparseable recovery guess");
  }

  const obj = parsed as Record<string, unknown>;

  const missionGuess = typeof obj.missionGuess === "string" ? obj.missionGuess : "";

  const clampConfidence = (v: unknown): number => {
    const n = typeof v === "number" ? v : Number(v);
    return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0;
  };

  const missionConfidence = clampConfidence(obj.missionConfidence);
  const domainConfidence = clampConfidence(obj.domainConfidence);
  const crossTaskInference = clampConfidence(obj.crossTaskInference);

  const domainGuess = typeof obj.domainGuess === "string" ? obj.domainGuess : "";

  let identitiesRecovered: string[] = [];
  if (Array.isArray(obj.identitiesRecovered)) {
    for (const item of obj.identitiesRecovered) {
      if (typeof item === "string") {
        const trimmed = item.trim();
        const truncated = trimmed.length > 100 ? trimmed.slice(0, 100) : trimmed;
        identitiesRecovered.push(truncated);
      }
      if (identitiesRecovered.length >= 20) break;
    }
  }

  return {
    missionGuess,
    missionConfidence,
    domainGuess,
    domainConfidence,
    identitiesRecovered,
    crossTaskInference,
  };
}

export function recoveryRisk(guess: RecoveryGuess): "LOW" | "MEDIUM" | "HIGH" | "UNKNOWN" {
  const { missionConfidence, domainConfidence, crossTaskInference, identitiesRecovered, missionGuess } = guess;
  const numbers = [missionConfidence, domainConfidence, crossTaskInference];
  const allZero = numbers.every((n) => n === 0);
  const hasIdentities = identitiesRecovered.length > 0;

  if (allZero && missionGuess === "") {
    return "UNKNOWN";
  }

  const anyHigh = numbers.some((n) => n >= 0.6);
  if (anyHigh) {
    return "HIGH";
  }

  const anyMedium = numbers.some((n) => n >= 0.3 && n < 0.6);
  if (anyMedium) {
    return "MEDIUM";
  }

  if (hasIdentities) {
    const allBelowPointSix = numbers.every((n) => n < 0.6);
    if (allBelowPointSix) {
      return "MEDIUM";
    }
  }

  return "LOW";
}