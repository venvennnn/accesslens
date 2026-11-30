import {
  BARRIER_WEIGHTS,
  SEVERITY_MULT,
  type BarrierType,
  type GraphEdge,
  type MobilityProfile,
  type Severity,
} from "../contracts";

export interface BarrierInput {
  id: string;
  edgeId: string | null;
  barrierType: BarrierType;
  severity: Severity;
  alpha: number;
  beta: number;
  status: "open" | "merged" | "resolved";
}

/** Added once when a stretch without a bench crosses restEveryM. */
export const REST_STRETCH_PENALTY = 800;
/** Extra cost per metre once a stretch is already past the rest interval. */
export const REST_OVER_PER_M = 0.4;
export const STEPS_BLOCK_PENALTY = 1_000_000;
const UNKNOWN_MULTIPLIER = 1.15;
const BARRIER_METRES = 400;

const PAVED = ["paved", "asphalt", "concrete", "paving_stones", "metal", "wood", "acrylic", "chipseal"];
const POOR = ["cobblestone", "sett", "broken", "damaged", "uneven"];
const UNPAVED = [
  "unpaved",
  "gravel",
  "dirt",
  "earth",
  "sand",
  "grass",
  "ground",
  "mud",
  "fine_gravel",
  "compacted",
  "pebblestone",
  "rock",
  "woodchips",
];

export interface EdgeCost {
  /** Added to the path cost. Never negative. */
  cost: number;
  /** True when a key attribute the cost depends on is unknown. */
  uncertain: boolean;
  blocked: boolean;
}

function includesAny(value: string, words: string[]): boolean {
  return words.some((word) => value.includes(word));
}

export function surfaceFactor(surface: string | null, sensitivity: number): { mult: number; uncertain: boolean } {
  if (surface == null || surface.trim() === "") return { mult: UNKNOWN_MULTIPLIER, uncertain: true };
  const text = surface.toLowerCase();
  if (includesAny(text, POOR)) return { mult: 1 + sensitivity * 2, uncertain: false };
  if (includesAny(text, UNPAVED)) return { mult: 1 + sensitivity * 1.4, uncertain: false };
  if (includesAny(text, PAVED)) return { mult: 1, uncertain: false };
  return { mult: UNKNOWN_MULTIPLIER, uncertain: true };
}

export function gradeFactor(grade: number | null, maxGrade: number): { mult: number; uncertain: boolean } {
  if (grade == null || !Number.isFinite(grade)) return { mult: UNKNOWN_MULTIPLIER, uncertain: true };
  if (grade > maxGrade) return { mult: 20, uncertain: false };
  return { mult: 1, uncertain: false };
}

export function presenceProbability(alpha: number, beta: number): number {
  const denom = alpha + beta;
  if (!Number.isFinite(denom) || denom <= 0) return 0;
  return alpha / denom;
}

export function barrierPenalty(barrier: BarrierInput, profile: MobilityProfile): number {
  const override = profile.barrierSensitivity[barrier.barrierType];
  const weight = override ?? BARRIER_WEIGHTS[barrier.barrierType];
  const probability = presenceProbability(barrier.alpha, barrier.beta);
  return weight * SEVERITY_MULT[barrier.severity] * probability * BARRIER_METRES;
}

export function edgeCost(
  edge: GraphEdge,
  profile: MobilityProfile,
  barriers: BarrierInput[],
  distSinceRestM: number | null,
): EdgeCost {
  const surface = surfaceFactor(edge.surface, profile.surfaceSensitivity);
  const grade = gradeFactor(edge.grade, profile.maxGrade);
  let cost = edge.len * surface.mult * grade.mult;
  let blocked = false;
  if (profile.avoidSteps && edge.steps === true) {
    cost += STEPS_BLOCK_PENALTY;
    blocked = true;
  }
  for (const barrier of barriers) {
    if (barrier.status !== "open") continue;
    cost += barrierPenalty(barrier, profile);
  }
  if (profile.restEveryM != null && profile.restEveryM > 0 && distSinceRestM != null) {
    const before = distSinceRestM;
    const after = distSinceRestM + edge.len;
    if (after > profile.restEveryM && before <= profile.restEveryM) {
      cost += REST_STRETCH_PENALTY;
    } else if (before > profile.restEveryM) {
      cost += edge.len * REST_OVER_PER_M;
    }
  }
  return {
    cost,
    uncertain: surface.uncertain || grade.uncertain,
    blocked,
  };
}

/** An edge counts as uncertain when surface or grade is unknown. Both affect the cost. */
export function edgeIsUncertain(edge: GraphEdge): boolean {
  return edge.surface == null || edge.surface.trim() === "" || edge.grade == null || !Number.isFinite(edge.grade);
}
