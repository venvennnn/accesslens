import {
  InferenceMode,
  getGenerativeModel,
  type GenerativeModel,
  type InferenceMode as Mode,
  type Part,
  type Schema,
} from "firebase/ai";
import type { InferenceSourceLabel } from "../contracts";
import { getAi, getRemoteSettings } from "../firebase/init";
import { logAi } from "./log";
import { HybridValidationError, parseJsonText } from "./validate";

export type AiFeature = "A" | "B" | "C" | "D" | "E" | "F" | "H" | "smoke";

export interface HybridModelOptions {
  schema?: Schema;
  systemInstruction?: string;
  expectsImage?: boolean;
}

export type HybridPart =
  | { text: string }
  | { inlineData: { mimeType: "image/jpeg" | "image/png"; data: string } };

export interface HybridResult<T> {
  text: string;
  data: T | null;
  inferenceSource: InferenceSourceLabel | null;
  latencyMs: number;
  feature: AiFeature;
}

export class HybridConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HybridConfigError";
  }
}

const FEATURE_MODE: Record<AiFeature, Mode> = {
  A: InferenceMode.PREFER_ON_DEVICE,
  B: InferenceMode.PREFER_ON_DEVICE,
  C: InferenceMode.PREFER_ON_DEVICE,
  D: InferenceMode.PREFER_ON_DEVICE,
  E: InferenceMode.PREFER_ON_DEVICE,
  F: InferenceMode.PREFER_IN_CLOUD,
  H: InferenceMode.PREFER_IN_CLOUD,
  smoke: InferenceMode.PREFER_ON_DEVICE,
};

const DEFAULT_CLOUD_MODEL = "gemini-3.5-flash-lite";

export type DevicePhase = "unknown" | "unavailable" | "downloadable" | "downloading" | "available" | "ready";

export interface DeviceSnapshot {
  phase: DevicePhase;
  progress: number | null;
  detail: string;
}

let snapshot: DeviceSnapshot = {
  phase: "unknown",
  progress: null,
  detail: "On-device model has not been checked yet.",
};
const deviceListeners = new Set<() => void>();

function publish(next: DeviceSnapshot): void {
  snapshot = next;
  for (const listener of deviceListeners) listener();
}

export function getDeviceSnapshot(): DeviceSnapshot {
  return snapshot;
}

export function subscribeDevice(listener: () => void): () => void {
  deviceListeners.add(listener);
  return () => deviceListeners.delete(listener);
}

export async function probeOnDevice(): Promise<void> {
  const scope = globalThis as { LanguageModel?: { availability?: () => Promise<string> } };
  if (!scope.LanguageModel?.availability) {
    publish({
      phase: "unavailable",
      progress: null,
      detail: "On-device model: unavailable → cloud fallback",
    });
    return;
  }
  try {
    const availability = await scope.LanguageModel.availability();
    if (availability === "available") {
      publish({ phase: "available", progress: 1, detail: "On-device model: available" });
    } else if (availability === "downloading") {
      publish({ phase: "downloading", progress: null, detail: "On-device model: downloading" });
    } else if (availability === "downloadable") {
      publish({ phase: "downloadable", progress: 0, detail: "On-device model: ready to download" });
    } else {
      publish({ phase: "unavailable", progress: null, detail: "On-device model: unavailable → cloud fallback" });
    }
  } catch {
    publish({ phase: "unavailable", progress: null, detail: "On-device model: unavailable → cloud fallback" });
  }
}

function remoteMode(): Mode | null {
  const settings = getRemoteSettings();
  const raw = settings.inferenceMode;
  if (raw === "only_on_device") return InferenceMode.ONLY_ON_DEVICE;
  if (raw === "only_in_cloud") return InferenceMode.ONLY_IN_CLOUD;
  if (raw === "prefer_in_cloud") return InferenceMode.PREFER_IN_CLOUD;
  if (raw === "prefer_on_device") return null;
  return null;
}

export function modeFor(feature: AiFeature): Mode {
  return remoteMode() ?? FEATURE_MODE[feature];
}

function cloudModel(): string {
  const override = getRemoteSettings().cloudModel.trim();
  return override || DEFAULT_CLOUD_MODEL;
}

export function getHybridModel(feature: AiFeature, options: HybridModelOptions = {}): GenerativeModel {
  const ai = getAi();
  if (!ai) throw new HybridConfigError("Firebase is not configured, so hybrid inference cannot run.");
  const mode = modeFor(feature);
  const expectsImage = options.expectsImage === true;
  return getGenerativeModel(ai, {
    mode,
    inCloudParams: {
      model: cloudModel(),
      systemInstruction: options.systemInstruction,
      generationConfig: options.schema
        ? { responseMimeType: "application/json", responseSchema: options.schema }
        : undefined,
    },
    onDeviceParams: {
      createOptions: {
        expectedInputs: expectsImage
          ? [{ type: "text", languages: ["en"] }, { type: "image" }]
          : [{ type: "text", languages: ["en"] }],
        expectedOutputs: [{ type: "text", languages: ["en"] }],
        initialPrompts: options.systemInstruction
          ? [{ role: "system", content: [{ type: "text", value: options.systemInstruction }] }]
          : undefined,
      },
      promptOptions: options.schema ? { responseConstraint: options.schema } : undefined,
    },
  });
}

function toSdkPart(part: HybridPart): string | Part {
  if ("text" in part) return { text: part.text };
  return { inlineData: { mimeType: part.inlineData.mimeType, data: part.inlineData.data } };
}

function labelSource(value: string | undefined): InferenceSourceLabel | null {
  if (value === "on_device" || value === "ON_DEVICE") return "ON_DEVICE";
  if (value === "in_cloud" || value === "IN_CLOUD") return "IN_CLOUD";
  return null;
}

let deviceWarmStarted = false;

async function warmDevice(model: GenerativeModel, mode: Mode): Promise<void> {
  if (mode === InferenceMode.ONLY_IN_CLOUD) return;
  if (deviceWarmStarted && mode !== InferenceMode.ONLY_ON_DEVICE) return;
  deviceWarmStarted = true;
  const pending = model.initializeDeviceModel((progress) => {
    publish({
      phase: "downloading",
      progress,
      detail: `On-device model: downloading ${Math.round(progress * 100)}%`,
    });
  });
  if (mode === InferenceMode.ONLY_ON_DEVICE) {
    await pending;
    publish({ phase: "ready", progress: 1, detail: "On-device model: available" });
    return;
  }
  void pending
    .then(() => publish({ phase: "ready", progress: 1, detail: "On-device model: available" }))
    .catch(() => {
      publish({
        phase: "unavailable",
        progress: null,
        detail: "On-device model: unavailable → cloud fallback",
      });
    });
}

/** Start the on-device model download. Call this from a click or key press. */
export async function prepareOnDevice(): Promise<void> {
  const model = getHybridModel("smoke");
  publish({ phase: "downloading", progress: 0, detail: "On-device model: downloading" });
  await model.initializeDeviceModel((progress) => {
    publish({
      phase: "downloading",
      progress,
      detail: `On-device model: downloading ${Math.round(progress * 100)}%`,
    });
  });
  publish({ phase: "ready", progress: 1, detail: "On-device model: available" });
}

export async function runHybrid<T>(
  feature: AiFeature,
  parts: HybridPart[],
  options: HybridModelOptions & { validate?: (value: unknown) => T } = {},
): Promise<HybridResult<T>> {
  const started = performance.now();
  const model = getHybridModel(feature, options);
  await warmDevice(model, modeFor(feature));
  let attempt = 0;
  let lastError: unknown = null;
  const requestParts = parts.map(toSdkPart);
  while (attempt < 2) {
    attempt += 1;
    try {
      const sent = attempt === 1
        ? requestParts
        : [...requestParts, { text: "Your previous reply did not match the schema. Return only valid JSON." } satisfies Part];
      const result = await model.generateContent(sent);
      const text = result.response.text();
      const inferenceSource = labelSource(result.response.inferenceSource);
      const latencyMs = Math.round(performance.now() - started);
      if (!options.validate) {
        const success: HybridResult<T> = { text, data: null, inferenceSource, latencyMs, feature };
        logAi({ feature, inferenceSource, latencyMs, ok: true, detail: "text" });
        return success;
      }
      const data = options.validate(parseJsonText(text));
      logAi({ feature, inferenceSource, latencyMs, ok: true, detail: "valid json" });
      return { text, data, inferenceSource, latencyMs, feature };
    } catch (error) {
      lastError = error;
      if (!(error instanceof HybridValidationError) && !(error instanceof SyntaxError)) break;
    }
  }
  const latencyMs = Math.round(performance.now() - started);
  const message = lastError instanceof Error ? lastError.message : "Hybrid inference failed.";
  logAi({ feature, inferenceSource: null, latencyMs, ok: false, detail: message });
  throw lastError instanceof Error ? lastError : new Error(message);
}
