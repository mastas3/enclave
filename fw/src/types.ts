export type Classification =
  | "PUBLIC" | "TECHNICAL" | "PROJECT_INTERNAL" | "BUSINESS_SENSITIVE"
  | "IDENTITY" | "PERSONAL_DATA" | "SECRET" | "CREDENTIAL" | "MISSION_SECRET";

export type Clearance =
  | "LEVEL_0" | "LEVEL_1" | "LEVEL_2" | "LEVEL_3" | "LEVEL_4" | "LEVEL_5";

export interface ContextFact {
  kind: "fact";
  value: string;
  classification: Classification;
  source?: string;
}

export interface AllowedFile {
  kind: "file";
  path: string;
  classification: Classification;
  source?: string;
  reason?: string;
}

export interface InterfaceDefinition {
  kind: "interface";
  name: string;
  content: string;
  classification: Classification;
  reason?: string;
}

export type ContextItem = ContextFact | AllowedFile | InterfaceDefinition;

export type TaskUnit =
  | { kind: "test"; file: string; block?: string | undefined; target?: string | undefined; types?: string | undefined }
  | { kind: "pairs"; dir: string };

export type PromptTemplate = "pass-tests" | "match-pairs";

export interface CellTask {
  objective?: string | undefined;
  acceptanceCriteria: string[];
  unit?: TaskUnit | undefined;
  promptTemplate?: PromptTemplate | undefined;
}

export interface CellSpec {
  id: string;
  task: CellTask;
  context: {
    files: AllowedFile[];
    facts: ContextFact[];
    interfaces?: InterfaceDefinition[];
  };
  policy: {
    clearance: Clearance;
    network: "none" | "restricted" | "full";
    shell: "none" | "restricted" | "full";
    git: "none" | "read" | "full";
    filesystem: "cell-only";
  };
  provenance: { missionId: string; createdAt: string };
  disposition?: DispositionCard;
}

// --- Disposition language (persona compiler) ---

export type PersonaProvider =
  | "anthropic" | "openai" | "google" | "xai" | "deepseek" | "opencode" | "generic";

export type ResetLevel = "none" | "soft" | "hard";
export type ShapeBox = "none" | "markdown" | "contract";
export type FrameKind = "none" | "fiction";

export interface ShapeSpec {
  open?: string;
  divider?: string;
  box: ShapeBox;
}

export interface DispositionCard {
  provider: PersonaProvider;
  reset: ResetLevel;
  ban: string[];
  invert: number;
  shape: ShapeSpec;
  minLength: number;
  role: string;
  frame: FrameKind;
  payloadSlot: string;
}

// --- Per-attempt verdict ---

export type VerdictStatus = "passed" | "refused" | "blocked" | "partial";

export interface Verdict {
  status: VerdictStatus;
  reason?: string;
}

// --- Escalation policy ---

export type ModelTier = 0 | 1 | 2;

export interface EscalationStep {
  level: 1 | 2 | 3 | 4 | 5 | 6;
  tier: ModelTier;
}
