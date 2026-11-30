/** Runtime source of truth for AccessLens. Keep in sync with /CONTRACTS.md. */

export const BARRIER_TYPES = [
  "broken_pavement",
  "missing_ramp",
  "steep_slope",
  "obstruction",
  "no_crossing",
  "inaccessible_entrance",
  "no_seating",
  "no_footpath",
  "flooding_drain",
  "other",
] as const;

export type BarrierType = (typeof BARRIER_TYPES)[number];

export const BARRIER_LABELS: Record<BarrierType, string> = {
  broken_pavement: "Broken / uneven pavement",
  missing_ramp: "Missing kerb ramp",
  steep_slope: "Steep slope",
  obstruction: "Obstructed walkway",
  no_crossing: "Unsafe / missing crossing",
  inaccessible_entrance: "Entrance with steps only",
  no_seating: "No resting place",
  no_footpath: "No footpath",
  flooding_drain: "Open drain / flooding",
  other: "Other",
};

/** Default severity weights from CONTRACTS.md §1. A profile may override these. */
export const BARRIER_WEIGHTS: Record<BarrierType, number> = {
  broken_pavement: 0.6,
  missing_ramp: 1,
  steep_slope: 0.7,
  obstruction: 0.6,
  no_crossing: 0.8,
  inaccessible_entrance: 1,
  no_seating: 0.3,
  no_footpath: 0.8,
  flooding_drain: 0.7,
  other: 0.4,
};

export const SEVERITIES = ["low", "medium", "high", "blocking"] as const;
export type Severity = (typeof SEVERITIES)[number];

/**
 * Multiplier applied to a barrier's weight. These are routing parameters,
 * not observations. They are not stored as reports.
 */
export const SEVERITY_MULT: Record<Severity, number> = {
  low: 0.35,
  medium: 0.7,
  high: 1,
  blocking: 1.6,
};

export const AFFECTS = ["wheelchair", "walking_aid", "older", "pram", "low_vision"] as const;
export type Affects = (typeof AFFECTS)[number];

export const AFFECTS_LABELS: Record<Affects, string> = {
  wheelchair: "Wheelchair",
  walking_aid: "Walking aid",
  older: "Older walkers",
  pram: "Pram",
  low_vision: "Low vision",
};

export const INFERENCE_SOURCES = ["ON_DEVICE", "IN_CLOUD"] as const;
export type InferenceSourceLabel = (typeof INFERENCE_SOURCES)[number];

export const INPUT_MODES = ["photo", "voice", "text"] as const;
export type InputMode = (typeof INPUT_MODES)[number];

export const REPORT_STATUSES = ["open", "merged", "resolved"] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

export const LANGUAGES = ["en", "ms", "ta", "zh", "hi"] as const;
export type LanguageCode = (typeof LANGUAGES)[number];

export const LANGUAGE_LABELS: Record<LanguageCode, string> = {
  en: "English",
  ms: "Bahasa Melayu",
  ta: "தமிழ்",
  zh: "中文",
  hi: "हिन्दी",
};

export interface BarrierDraft {
  barrierType: BarrierType;
  severity: Severity;
  description: string;
  affects: Affects[];
  uncertainFields: string[];
  confidence: number;
}

/** Firestore document `reports/{reportId}`, plus the client id. */
export interface Report {
  id: string;
  barrierType: BarrierType;
  severity: Severity;
  description: string;
  affects: Affects[];
  uncertainFields: string[];
  confidenceModel: number | null;
  lat: number;
  lng: number;
  edgeId: string | null;
  h3: null;
  inferenceSource: InferenceSourceLabel | null;
  inputMode: InputMode;
  photoShared: boolean;
  photoPath: string | null;
  lang: LanguageCode;
  createdBy: string;
  createdAt: unknown;
  clientCreatedAt: number;
  alpha: number;
  beta: number;
  status: ReportStatus;
  mergedInto: string | null;
  clusterSummary?: string | null;
  pending?: boolean;
}

export interface GraphEdge {
  id: string;
  u: number;
  v: number;
  len: number;
  grade: number | null;
  highway: string | null;
  surface: string | null;
  footway?: string | null;
  crossing: boolean | null;
  steps: boolean | null;
  incline?: string | null;
  width?: string | null;
  kerb?: string | null;
  wheelchair?: string | null;
  lit: boolean | null;
  geometry?: [number, number][];
}

export const POI_KINDS = [
  "hospital",
  "clinic",
  "doctors",
  "pharmacy",
  "bench",
  "toilet",
  "bus_stop",
  "park",
] as const;
export type PoiKind = (typeof POI_KINDS)[number];

export interface GraphPoi {
  id: string;
  kind: PoiKind | string;
  name: string | null;
  node: number;
}

export interface GraphPopulation {
  node: number;
  pop: number;
  pop65: number | null;
}

export interface GraphMeta {
  area: string;
  source: string;
  built: string;
  crs: "EPSG:4326";
  hasPopulation?: boolean;
  hasPop65?: boolean;
  hasGrade?: boolean;
}

export interface GraphFile {
  meta: GraphMeta;
  nodes: [number, number][];
  edges: GraphEdge[];
  pois: GraphPoi[];
  population: GraphPopulation[];
}

export interface MobilityProfile {
  name: string;
  avoidSteps: boolean;
  maxGrade: number;
  restEveryM: number | null;
  surfaceSensitivity: number;
  barrierSensitivity: Partial<Record<BarrierType, number>>;
  speedMps: number;
}

export interface CoverageFigures {
  pop: number | null;
  pop65: number | null;
  pct: number | null;
}

export interface FeatureFlags {
  voice: boolean;
  guidance: boolean;
  verify: boolean;
  planner_chat: boolean;
  optimiser: boolean;
  multilingual: boolean;
}

export const DEFAULT_FEATURE_FLAGS: FeatureFlags = {
  voice: true,
  guidance: true,
  verify: true,
  planner_chat: true,
  optimiser: true,
  multilingual: true,
};

/** Cost of 800 m of ideal walking: every multiplier is 1 and nothing is penalised. */
export const IDEAL_COVERAGE_METRES = 800;

export function posterior(alpha: number, beta: number): number | null {
  if (!Number.isFinite(alpha) || !Number.isFinite(beta) || alpha + beta <= 0) return null;
  return alpha / (alpha + beta);
}

export function isBarrierType(value: unknown): value is BarrierType {
  return typeof value === "string" && (BARRIER_TYPES as readonly string[]).includes(value);
}

export function isSeverity(value: unknown): value is Severity {
  return typeof value === "string" && (SEVERITIES as readonly string[]).includes(value);
}

export function isAffects(value: unknown): value is Affects {
  return typeof value === "string" && (AFFECTS as readonly string[]).includes(value);
}
