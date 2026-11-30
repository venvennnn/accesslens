import {
  FunctionCallingMode,
  InferenceMode,
  Schema,
  getGenerativeModel,
  type FunctionDeclaration,
  type Part,
} from "firebase/ai";
import type { InferenceSourceLabel } from "../contracts";
import { getAi, getRemoteSettings } from "../firebase/init";
import { HybridConfigError } from "./hybrid";
import { logAi } from "./log";

export interface ToolTrace {
  name: string;
  args: Record<string, unknown>;
  result: unknown;
}

export interface AskResult {
  explanation: string;
  calls: ToolTrace[];
  inferenceSource: InferenceSourceLabel | null;
  latencyMs: number;
}

const TOOLS: FunctionDeclaration[] = [
  {
    name: "coverage",
    description: "Residents who can reach a kind of place under the mobility profile. Numbers are computed locally. null means the raster is missing.",
    parameters: Schema.object({
      properties: {
        poiKind: Schema.string({ description: "clinic (hospital, clinic and doctors), pharmacy, park, bench, toilet or bus_stop" }),
        profile: Schema.string({ description: "wheelchair, walking_aid, older, pram, low_vision or default" }),
        maxCost: Schema.number({ description: "Optional. Cost of ideal walking metres. Omit to use 800." }),
      },
      optionalProperties: ["profile", "maxCost"],
    }),
  },
  {
    name: "topBlockingBarriers",
    description: "Open barriers ranked by how many residents fixing each one alone would newly cover.",
    parameters: Schema.object({
      properties: {
        poiKind: Schema.string(),
        profile: Schema.string(),
        k: Schema.integer(),
        maxCost: Schema.number(),
      },
      optionalProperties: ["profile", "maxCost"],
    }),
  },
  {
    name: "simulateFixes",
    description: "Coverage before and after removing the penalties of the given report ids.",
    parameters: Schema.object({
      properties: {
        reportIds: Schema.array({ items: Schema.string() }),
        poiKind: Schema.string(),
        profile: Schema.string(),
        maxCost: Schema.number(),
      },
      optionalProperties: ["profile", "maxCost"],
    }),
  },
  {
    name: "optimiseBudget",
    description: "Greedy set of N barrier fixes that increases coverage the most.",
    parameters: Schema.object({
      properties: {
        budgetCount: Schema.integer(),
        poiKind: Schema.string(),
        profile: Schema.string(),
        maxCost: Schema.number(),
      },
      optionalProperties: ["profile", "maxCost"],
    }),
  },
  {
    name: "equityBreakdown",
    description: "Coverage by 300 m zone against the share of residents aged 65+. Unavailable when the 65+ raster is missing.",
    parameters: Schema.object({
      properties: {
        poiKind: Schema.string(),
        profile: Schema.string(),
      },
      optionalProperties: ["profile"],
    }),
  },
];

function labelSource(value: string | undefined): InferenceSourceLabel | null {
  if (value === "on_device" || value === "ON_DEVICE") return "ON_DEVICE";
  if (value === "in_cloud" || value === "IN_CLOUD") return "IN_CLOUD";
  return null;
}

function argsOf(value: object): Record<string, unknown> {
  const record: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) record[key] = entry;
  return record;
}

/**
 * Planner question answering. Cloud only: on-device Gemini Nano cannot call tools.
 * The model picks a tool. This module runs the supplied local function and asks
 * the model to explain that result without inventing figures.
 */
export async function askTheMap(
  question: string,
  runTool: (name: string, args: Record<string, unknown>) => Promise<unknown> | unknown,
): Promise<AskResult> {
  const ai = getAi();
  if (!ai) throw new HybridConfigError("Firebase is not configured, so Ask the map cannot run.");
  const started = performance.now();
  const override = getRemoteSettings().cloudModel.trim();
  const model = getGenerativeModel(ai, {
    mode: InferenceMode.ONLY_IN_CLOUD,
    inCloudParams: {
      model: override || "gemini-3.5-flash-lite",
      tools: [{ functionDeclarations: TOOLS }],
      toolConfig: { functionCallingConfig: { mode: FunctionCallingMode.ANY } },
      systemInstruction:
        "You help a city planner. Call one of the tools. Never calculate population, coverage, distances or rankings yourself. After the tool result arrives, explain it in plain sentences and quote its numbers exactly. If a value is null, say it is unknown.",
    },
  });
  try {
    const chat = model.startChat();
    let result = await chat.sendMessage(question);
    const calls: ToolTrace[] = [];
    for (let turn = 0; turn < 3; turn++) {
      const functionCalls = result.response.functionCalls() ?? [];
      if (functionCalls.length === 0) break;
      const parts: Part[] = [];
      for (const call of functionCalls) {
        const args = argsOf(call.args);
        let toolResult: unknown;
        try {
          toolResult = await runTool(call.name, args);
        } catch (error) {
          toolResult = { error: error instanceof Error ? error.message : "The tool failed." };
        }
        calls.push({ name: call.name, args, result: toolResult });
        const responseBody = typeof toolResult === "object" && toolResult !== null ? toolResult : { value: toolResult };
        parts.push({ functionResponse: { name: call.name, response: responseBody as object } });
      }
      result = await chat.sendMessage(parts);
    }
    const explanation = result.response.text();
    const inferenceSource = labelSource(result.response.inferenceSource);
    const latencyMs = Math.round(performance.now() - started);
    logAi({
      feature: "G",
      inferenceSource,
      latencyMs,
      ok: calls.length > 0,
      detail: calls.length > 0 ? calls.map((call) => call.name).join(", ") : "no tool call",
    });
    return { explanation, calls, inferenceSource, latencyMs };
  } catch (error) {
    const latencyMs = Math.round(performance.now() - started);
    const message = error instanceof Error ? error.message : "Ask the map failed.";
    logAi({ feature: "G", inferenceSource: null, latencyMs, ok: false, detail: message });
    throw error;
  }
}
