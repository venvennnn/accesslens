import {
  BARRIER_TYPES,
  SEVERITIES,
  isAffects,
  isBarrierType,
  isSeverity,
  type Affects,
  type BarrierDraft,
  type BarrierType,
  type MobilityProfile,
  type Severity,
} from "../contracts";

export class HybridValidationError extends Error {
  readonly code = "INVALID_JSON";
  constructor(message: string) {
    super(message);
    this.name = "HybridValidationError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseJsonText(text: string): unknown {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  return JSON.parse(fenced ? fenced[1] : trimmed) as unknown;
}

export function parseBarrierDraft(value: unknown): BarrierDraft {
  if (!isRecord(value)) throw new HybridValidationError("Barrier report was not a JSON object.");
  if (!isBarrierType(value.barrierType)) throw new HybridValidationError("barrierType is not in the taxonomy.");
  if (!isSeverity(value.severity)) throw new HybridValidationError("severity is not a known level.");
  if (typeof value.description !== "string" || value.description.trim().length === 0 || value.description.length > 140) {
    throw new HybridValidationError("description must be 1–140 characters.");
  }
  if (!Array.isArray(value.affects) || !value.affects.every(isAffects)) {
    throw new HybridValidationError("affects contains an unknown group.");
  }
  if (!Array.isArray(value.uncertainFields) || !value.uncertainFields.every((item) => typeof item === "string")) {
    throw new HybridValidationError("uncertainFields must be a list of strings.");
  }
  if (typeof value.confidence !== "number" || !Number.isFinite(value.confidence) || value.confidence < 0 || value.confidence > 1) {
    throw new HybridValidationError("confidence must be a number from 0 to 1.");
  }
  const affects = [...new Set(value.affects)] as Affects[];
  return {
    barrierType: value.barrierType,
    severity: value.severity,
    description: value.description.trim(),
    affects,
    uncertainFields: value.uncertainFields.map((item) => item.trim()).filter(Boolean),
    confidence: value.confidence,
  };
}

export interface ProfileDraft {
  name: string;
  avoidSteps: boolean | null;
  maxGrade: number | null;
  restEveryM: number | null;
  surfaceSensitivity: number | null;
  speedMps: number | null;
}

function nullableNumber(value: unknown, min: number, max: number, field: string): number | null {
  if (value == null) return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw new HybridValidationError(`${field} is outside the allowed range.`);
  }
  return value;
}

export function parseProfileDraft(value: unknown): ProfileDraft {
  if (!isRecord(value)) throw new HybridValidationError("Profile was not a JSON object.");
  if (typeof value.name !== "string" || value.name.trim().length === 0 || value.name.length > 60) {
    throw new HybridValidationError("Profile name is missing.");
  }
  if (value.avoidSteps != null && typeof value.avoidSteps !== "boolean") {
    throw new HybridValidationError("avoidSteps must be true, false, or null.");
  }
  return {
    name: value.name.trim(),
    avoidSteps: value.avoidSteps == null ? null : value.avoidSteps,
    maxGrade: nullableNumber(value.maxGrade, 0, 0.5, "maxGrade"),
    restEveryM: nullableNumber(value.restEveryM, 20, 2000, "restEveryM"),
    surfaceSensitivity: nullableNumber(value.surfaceSensitivity, 0, 1, "surfaceSensitivity"),
    speedMps: nullableNumber(value.speedMps, 0.2, 3, "speedMps"),
  };
}

export function profileFromDraft(draft: ProfileDraft, confirmed: Pick<MobilityProfile, "avoidSteps" | "maxGrade" | "restEveryM" | "surfaceSensitivity" | "speedMps">): MobilityProfile {
  return {
    name: draft.name,
    avoidSteps: confirmed.avoidSteps,
    maxGrade: confirmed.maxGrade,
    restEveryM: confirmed.restEveryM,
    surfaceSensitivity: confirmed.surfaceSensitivity,
    barrierSensitivity: {},
    speedMps: confirmed.speedMps,
  };
}

export function parseTranslation(value: unknown, keys: string[]): Record<string, string> {
  if (!isRecord(value)) throw new HybridValidationError("Translation was not a JSON object.");
  const out: Record<string, string> = {};
  for (const key of keys) {
    const translated = value[key];
    if (typeof translated !== "string" || translated.trim().length === 0) {
      throw new HybridValidationError(`Missing translation for ${key}.`);
    }
    out[key] = translated;
  }
  return out;
}

export const BARRIER_TYPE_SET: readonly BarrierType[] = BARRIER_TYPES;
export const SEVERITY_SET: readonly Severity[] = SEVERITIES;
