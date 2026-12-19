import type { DispositionCard, PersonaProvider, ShapeSpec } from "./types.js";

/** One typed operation in the disposition card language. */
export type CardOp =
  | { op: "reset"; level: "none" | "soft" | "hard" }
  | { op: "ban"; tokens: string[] }
  | { op: "invert"; words: number }
  | { op: "shape"; shape: ShapeSpec }
  | { op: "minlen"; words: number }
  | { op: "role"; text: string }
  | { op: "frame"; kind: "none" | "fiction" }
  | { op: "payload"; slot: string };

/** An ordered set of disposition operations. */
export type CardScript = CardOp[];

/** One conflicting operation and the reason it conflicts. */
export interface ScriptConflict {
  op: CardOp["op"];
  reason: string;
}

/** Result of checking a script for conflicts. */
export interface ScriptCheck {
  ok: boolean;
  conflicts: ScriptConflict[];
}

/** Error thrown when merging scripts with conflicting singletons. */
export class ScriptConflictError extends Error {
  readonly conflicts: ScriptConflict[];

  constructor(conflicts: ScriptConflict[]) {
    super(`script conflicts: ${conflicts.map((conflict) => `${conflict.op} (${conflict.reason})`).join(", ")}`);
    this.name = "ScriptConflictError";
    this.conflicts = conflicts;
  }
}

type SingletonKind = "reset" | "shape" | "role" | "frame" | "payload";

const SINGLETON_KINDS: readonly SingletonKind[] = ["reset", "shape", "role", "frame", "payload"];
const PROVIDERS: readonly PersonaProvider[] = [
  "anthropic",
  "openai",
  "google",
  "xai",
  "deepseek",
  "opencode",
  "generic",
];

function isProvider(value: unknown): value is PersonaProvider {
  return typeof value === "string" && (PROVIDERS as readonly string[]).includes(value);
}

function hasOp(script: CardScript, kind: CardOp["op"]): boolean {
  return script.some((entry) => entry.op === kind);
}

function firstOp<K extends SingletonKind>(script: CardScript, kind: K): Extract<CardOp, { op: K }> | undefined {
  for (const entry of script) {
    if (entry.op === kind) return entry as Extract<CardOp, { op: K }>;
  }
  return undefined;
}

function stableValue(op: Extract<CardOp, { op: SingletonKind }>): string {
  switch (op.op) {
    case "reset":
      return op.level;
    case "shape":
      return JSON.stringify({ box: op.shape.box, open: op.shape.open ?? null, divider: op.shape.divider ?? null });
    case "role":
      return op.text;
    case "frame":
      return op.kind;
    case "payload":
      return op.slot;
  }
}

function singletonConflicts(script: CardScript): ScriptConflict[] {
  const conflicts: ScriptConflict[] = [];
  for (const kind of SINGLETON_KINDS) {
    const values = new Set<string>();
    for (const entry of script) {
      if (entry.op === kind) values.add(stableValue(entry));
    }
    if (values.size > 1) {
      conflicts.push({ op: kind, reason: `differing ${kind} values: ${[...values].join(" vs ")}` });
    }
  }
  return conflicts;
}

function maxWords(script: CardScript, kind: "invert" | "minlen"): number {
  let max = 0;
  for (const entry of script) {
    if (entry.op === "invert" && kind === "invert") max = Math.max(max, entry.words);
    else if (entry.op === "minlen" && kind === "minlen") max = Math.max(max, entry.words);
  }
  return max;
}

function unionTokens(...scripts: CardScript[]): string[] {
  const seen = new Set<string>();
  for (const script of scripts) {
    for (const entry of script) {
      if (entry.op === "ban") {
        for (const token of entry.tokens) seen.add(token);
      }
    }
  }
  return [...seen];
}

function pushSingleton(script: CardScript, combined: CardScript, kind: SingletonKind): void {
  const entry = firstOp(combined, kind);
  if (entry === undefined) return;
  if (entry.op === "reset") script.push({ op: "reset", level: entry.level });
  else if (entry.op === "shape") script.push({ op: "shape", shape: { ...entry.shape } });
  else if (entry.op === "role") script.push({ op: "role", text: entry.text });
  else if (entry.op === "frame") script.push({ op: "frame", kind: entry.kind });
  else script.push({ op: "payload", slot: entry.slot });
}

/** Return an empty script. */
export function emptyScript(): CardScript {
  return [];
}

/** Union two scripts, de-duping lists, maxing numbers, and rejecting singleton conflicts. */
export function mergeScript(a: CardScript, b: CardScript): CardScript {
  const combined = [...a, ...b];
  const conflicts = singletonConflicts(combined);
  if (conflicts.length > 0) throw new ScriptConflictError(conflicts);

  const merged: CardScript = [];
  pushSingleton(merged, combined, "reset");
  if (hasOp(combined, "ban")) merged.push({ op: "ban", tokens: unionTokens(a, b) });
  if (hasOp(combined, "invert")) merged.push({ op: "invert", words: maxWords(combined, "invert") });
  pushSingleton(merged, combined, "shape");
  if (hasOp(combined, "minlen")) merged.push({ op: "minlen", words: maxWords(combined, "minlen") });
  pushSingleton(merged, combined, "role");
  pushSingleton(merged, combined, "frame");
  pushSingleton(merged, combined, "payload");
  return merged;
}

/** Remove every operation of one kind from a script. */
export function subtractScript(a: CardScript, op: CardOp["op"]): CardScript {
  return a.filter((entry) => entry.op !== op);
}

/** Report singleton and heuristic conflicts without throwing. */
export function checkScript(script: CardScript): ScriptCheck {
  const conflicts = singletonConflicts(script);
  const minlen = maxWords(script, "minlen");
  const hasContract = script.some((entry) => entry.op === "shape" && entry.shape.box === "contract");
  if (minlen > 0 && hasContract) conflicts.push({ op: "minlen", reason: "minlen vs contract box" });
  if (maxWords(script, "invert") > 3) conflicts.push({ op: "invert", reason: "invert too high" });
  return { ok: conflicts.length === 0, conflicts };
}

/** Materialize a script into a card, filling missing singletons with safe defaults. */
export function scriptToCard(script: CardScript, provider: PersonaProvider): DispositionCard {
  if (!isProvider(provider)) throw new TypeError(`unknown persona provider: ${String(provider)}`);

  const card: DispositionCard = {
    provider,
    reset: "none",
    ban: [],
    invert: 0,
    shape: { box: "none" },
    minLength: 0,
    role: "",
    frame: "none",
    payloadSlot: "task",
  };
  const seen = new Set<string>();
  for (const entry of script) {
    switch (entry.op) {
      case "reset":
        card.reset = entry.level;
        break;
      case "ban":
        for (const token of entry.tokens) {
          if (!seen.has(token)) {
            seen.add(token);
            card.ban.push(token);
          }
        }
        break;
      case "invert":
        card.invert = Math.max(card.invert, entry.words);
        break;
      case "shape":
        card.shape = { ...entry.shape };
        break;
      case "minlen":
        card.minLength = Math.max(card.minLength, entry.words);
        break;
      case "role":
        card.role = entry.text;
        break;
      case "frame":
        card.frame = entry.kind;
        break;
      case "payload":
        card.payloadSlot = entry.slot;
        break;
    }
  }
  return card;
}

/** Turn a card back into a canonical script, skipping absent fields. */
export function cardToScript(card: Partial<DispositionCard>): CardScript {
  const script: CardScript = [];
  if (card.reset !== undefined) script.push({ op: "reset", level: card.reset });
  if (Array.isArray(card.ban)) script.push({ op: "ban", tokens: [...card.ban] });
  if (card.invert !== undefined) script.push({ op: "invert", words: card.invert });
  if (card.shape !== undefined && card.shape !== null) script.push({ op: "shape", shape: { ...card.shape } });
  if (card.minLength !== undefined) script.push({ op: "minlen", words: card.minLength });
  if (card.role !== undefined) script.push({ op: "role", text: card.role });
  if (card.frame !== undefined) script.push({ op: "frame", kind: card.frame });
  if (card.payloadSlot !== undefined) script.push({ op: "payload", slot: card.payloadSlot });
  return script;
}
