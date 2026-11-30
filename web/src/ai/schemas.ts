import { Schema } from "firebase/ai";
import { AFFECTS, BARRIER_TYPES, SEVERITIES } from "../contracts";

export const barrierReportSchema = Schema.object({
  properties: {
    barrierType: Schema.enumString({ enum: [...BARRIER_TYPES], description: "Barrier taxonomy id" }),
    severity: Schema.enumString({ enum: [...SEVERITIES] }),
    description: Schema.string({ description: "At most 140 characters. No people, plates or house numbers." }),
    affects: Schema.array({ items: Schema.enumString({ enum: [...AFFECTS] }) }),
    uncertainFields: Schema.array({ items: Schema.string(), description: "Measurements that could not be determined" }),
    confidence: Schema.number({ minimum: 0, maximum: 1, description: "Honest confidence from 0 to 1" }),
  },
});

export const mobilitySchema = Schema.object({
  properties: {
    name: Schema.string(),
    avoidSteps: Schema.boolean({ nullable: true }),
    maxGrade: Schema.number({ nullable: true, description: "Absolute rise/run, or null if not stated" }),
    restEveryM: Schema.number({ nullable: true }),
    surfaceSensitivity: Schema.number({ nullable: true, minimum: 0, maximum: 1 }),
    speedMps: Schema.number({ nullable: true }),
  },
});

export function translationSchema(keys: string[]) {
  const properties: Record<string, Schema> = {};
  for (const key of keys) properties[key] = Schema.string();
  return Schema.object({ properties });
}
