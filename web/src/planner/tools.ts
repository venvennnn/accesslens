import { IDEAL_COVERAGE_METRES, type MobilityProfile } from "../contracts";
import { type BarrierInput } from "../routing/costs";
import { coverage, equityBreakdown, optimiseBudget, simulateFixes, topBlockingBarriers } from "../routing/coverage";
import type { PreparedGraph } from "../routing/dijkstra";
import { PROFILES } from "../routing/profiles";

export interface ToolContext {
  graph: PreparedGraph;
  barriers: BarrierInput[];
  profile: MobilityProfile;
}

function profileOf(args: Record<string, unknown>, fallback: MobilityProfile): MobilityProfile {
  const name = typeof args.profile === "string" ? args.profile : "";
  const preset = PROFILES[name];
  return preset ? { ...preset, barrierSensitivity: { ...preset.barrierSensitivity } } : fallback;
}

function maxCostOf(args: Record<string, unknown>): number {
  const value = args.maxCost;
  if (typeof value === "number" && Number.isFinite(value) && value > 0 && value < 50000) return value;
  return IDEAL_COVERAGE_METRES;
}

function poiOf(args: Record<string, unknown>): string {
  return typeof args.poiKind === "string" && args.poiKind.trim() ? args.poiKind.trim() : "clinic";
}

/** Runs a planner tool on the real graph. Unknown ids are dropped. Missing population stays null. */
export function executePlannerTool(name: string, args: Record<string, unknown>, ctx: ToolContext): unknown {
  const profile = profileOf(args, ctx.profile);
  const poiKind = poiOf(args);
  const maxCost = maxCostOf(args);
  const known = new Set(ctx.barriers.map((barrier) => barrier.id));
  if (name === "coverage") {
    const result = coverage(ctx.graph, poiKind, profile, maxCost, ctx.barriers);
    return { ...result, poiKind, profile: profile.name, maxCost };
  }
  if (name === "topBlockingBarriers") {
    const k = typeof args.k === "number" && args.k > 0 ? Math.min(20, Math.round(args.k)) : 5;
    return { barriers: topBlockingBarriers(ctx.graph, poiKind, profile, k, ctx.barriers, maxCost), poiKind, profile: profile.name, maxCost };
  }
  if (name === "simulateFixes") {
    const requested = Array.isArray(args.reportIds) ? args.reportIds.filter((id): id is string => typeof id === "string" && known.has(id)) : [];
    const result = simulateFixes(ctx.graph, requested, poiKind, profile, ctx.barriers, maxCost);
    return { ...result, reportIds: requested, poiKind, profile: profile.name, maxCost };
  }
  if (name === "optimiseBudget") {
    const budgetCount = typeof args.budgetCount === "number" && args.budgetCount > 0 ? Math.min(20, Math.round(args.budgetCount)) : 1;
    const result = optimiseBudget(ctx.graph, budgetCount, poiKind, profile, ctx.barriers, maxCost);
    return { ...result, budgetCount, poiKind, profile: profile.name, maxCost };
  }
  if (name === "equityBreakdown") {
    return equityBreakdown(ctx.graph, poiKind, profile, ctx.barriers, maxCost);
  }
  return { error: `Unknown tool ${name}` };
}
