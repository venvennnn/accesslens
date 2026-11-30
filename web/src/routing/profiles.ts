import type { MobilityProfile } from "../contracts";

export const PROFILES: Record<string, MobilityProfile> = {
  wheelchair: {
    name: "wheelchair",
    avoidSteps: true,
    maxGrade: 0.05,
    restEveryM: null,
    surfaceSensitivity: 0.9,
    barrierSensitivity: {
      missing_ramp: 1,
      steep_slope: 1,
      no_footpath: 1,
      inaccessible_entrance: 1,
      broken_pavement: 0.8,
    },
    speedMps: 0.9,
  },
  walking_aid: {
    name: "walking_aid",
    avoidSteps: true,
    maxGrade: 0.08,
    restEveryM: 400,
    surfaceSensitivity: 0.85,
    barrierSensitivity: {
      broken_pavement: 0.9,
      missing_ramp: 0.8,
      steep_slope: 0.8,
    },
    speedMps: 0.8,
  },
  older: {
    name: "older",
    avoidSteps: false,
    maxGrade: 0.08,
    restEveryM: 200,
    surfaceSensitivity: 0.6,
    barrierSensitivity: {
      no_seating: 0.8,
      steep_slope: 0.7,
      no_crossing: 0.5,
    },
    speedMps: 0.7,
  },
  pram: {
    name: "pram",
    avoidSteps: true,
    maxGrade: 0.08,
    restEveryM: null,
    surfaceSensitivity: 0.7,
    barrierSensitivity: {
      missing_ramp: 1,
      no_footpath: 0.9,
      inaccessible_entrance: 1,
      broken_pavement: 0.6,
    },
    speedMps: 1,
  },
  low_vision: {
    name: "low_vision",
    avoidSteps: false,
    maxGrade: 0.12,
    restEveryM: null,
    surfaceSensitivity: 0.3,
    barrierSensitivity: {
      no_crossing: 1,
      obstruction: 0.7,
    },
    speedMps: 0.9,
  },
  default: {
    name: "default",
    avoidSteps: false,
    maxGrade: 0.2,
    restEveryM: null,
    surfaceSensitivity: 0.1,
    barrierSensitivity: {},
    speedMps: 1.3,
  },
};

export const PROFILE_ORDER = ["wheelchair", "walking_aid", "older", "pram", "low_vision", "default"] as const;

const STORAGE_KEY = "accesslens.profile";

export function loadProfile(): MobilityProfile {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...PROFILES.wheelchair, barrierSensitivity: { ...PROFILES.wheelchair.barrierSensitivity } };
    const parsed = JSON.parse(raw) as MobilityProfile;
    if (!parsed || typeof parsed !== "object" || typeof parsed.maxGrade !== "number") {
      return { ...PROFILES.wheelchair, barrierSensitivity: { ...PROFILES.wheelchair.barrierSensitivity } };
    }
    return parsed;
  } catch {
    return { ...PROFILES.wheelchair, barrierSensitivity: { ...PROFILES.wheelchair.barrierSensitivity } };
  }
}

export function saveProfile(profile: MobilityProfile): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
}

export function cloneProfile(profile: MobilityProfile): MobilityProfile {
  return {
    ...profile,
    barrierSensitivity: { ...profile.barrierSensitivity },
  };
}
