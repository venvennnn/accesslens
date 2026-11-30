import { IDEAL_COVERAGE_METRES, type CoverageFigures, type MobilityProfile } from "../contracts";
import type { BarrierInput } from "./costs";
import { indexBarriers, multiSourceCost, type PreparedGraph } from "./dijkstra";

export interface ZoneEquity {
  id: string;
  pop: number;
  pop65: number | null;
  coveredPop: number;
  coveragePct: number | null;
  pop65Share: number | null;
}

export interface EquityResult {
  available: boolean;
  reason: string | null;
  zones: ZoneEquity[];
}

export interface RankedBarrier {
  reportId: string;
  popUnlocked: number | null;
  pop65Unlocked: number | null;
  nodesUnlocked: number;
}

export interface OptimiserStep extends RankedBarrier {
  step: number;
  cumulativePop: number | null;
  cumulativeNodes: number;
}

const HEALTH = new Set(["clinic", "hospital", "doctors"]);

export function nodesForPoiKind(graph: PreparedGraph, poiKind: string): number[] {
  const wanted = new Set<string>();
  if (poiKind === "clinic" || poiKind === "healthcare") {
    for (const kind of HEALTH) wanted.add(kind);
  } else {
    wanted.add(poiKind);
  }
  const nodes = new Set<number>();
  for (const poi of graph.file.pois) {
    if (wanted.has(poi.kind)) nodes.add(poi.node);
  }
  return [...nodes];
}

export function coverage(
  graph: PreparedGraph,
  poiKind: string,
  profile: MobilityProfile,
  maxCost: number = IDEAL_COVERAGE_METRES,
  barriers: BarrierInput[] = [],
  suppressIds: string[] = [],
): CoverageFigures & { coveredNodes: number; totalNodes: number } {
  const sources = nodesForPoiKind(graph, poiKind);
  const costs = sources.length === 0
    ? new Float64Array(graph.adj.length).fill(Number.POSITIVE_INFINITY)
    : multiSourceCost(graph, sources, profile, indexBarriers(barriers), new Set(suppressIds));
  let coveredNodes = 0;
  for (let i = 0; i < costs.length; i++) {
    if (costs[i] <= maxCost) coveredNodes += 1;
  }
  if (!graph.hasPopulation) {
    return { pop: null, pop65: null, pct: null, coveredNodes, totalNodes: graph.adj.length };
  }
  let pop = 0;
  let total = 0;
  let pop65 = 0;
  let total65 = 0;
  for (const [node, cell] of graph.population) {
    total += cell.pop;
    if (costs[node] <= maxCost) pop += cell.pop;
    if (graph.hasPop65 && cell.pop65 != null) {
      total65 += cell.pop65;
      if (costs[node] <= maxCost) pop65 += cell.pop65;
    }
  }
  return {
    pop,
    pop65: graph.hasPop65 ? pop65 : null,
    pct: total > 0 ? pop / total : null,
    coveredNodes,
    totalNodes: graph.adj.length,
  };
}

function deltaOf(before: CoverageFigures, after: CoverageFigures): CoverageFigures {
  return {
    pop: before.pop == null || after.pop == null ? null : after.pop - before.pop,
    pop65: before.pop65 == null || after.pop65 == null ? null : after.pop65 - before.pop65,
    pct: before.pct == null || after.pct == null ? null : after.pct - before.pct,
  };
}

export function simulateFixes(
  graph: PreparedGraph,
  reportIds: string[],
  poiKind: string,
  profile: MobilityProfile,
  barriers: BarrierInput[],
  maxCost: number = IDEAL_COVERAGE_METRES,
): { before: CoverageFigures; after: CoverageFigures; delta: CoverageFigures } {
  const before = coverage(graph, poiKind, profile, maxCost, barriers);
  const after = coverage(graph, poiKind, profile, maxCost, barriers, reportIds);
  return { before, after, delta: deltaOf(before, after) };
}

function openBarriers(barriers: BarrierInput[]): BarrierInput[] {
  return barriers.filter((barrier) => barrier.status === "open" && barrier.edgeId);
}

export function topBlockingBarriers(
  graph: PreparedGraph,
  poiKind: string,
  profile: MobilityProfile,
  k: number,
  barriers: BarrierInput[],
  maxCost: number = IDEAL_COVERAGE_METRES,
): RankedBarrier[] {
  const ranked = openBarriers(barriers).map((barrier) => {
    const before = coverage(graph, poiKind, profile, maxCost, barriers);
    const after = coverage(graph, poiKind, profile, maxCost, barriers, [barrier.id]);
    return {
      reportId: barrier.id,
      popUnlocked: before.pop == null || after.pop == null ? null : after.pop - before.pop,
      pop65Unlocked: before.pop65 == null || after.pop65 == null ? null : after.pop65 - before.pop65,
      nodesUnlocked: after.coveredNodes - before.coveredNodes,
    };
  });
  ranked.sort((a, b) => compareUnlocked(a, b));
  return ranked.slice(0, Math.max(0, k));
}

function compareUnlocked(a: RankedBarrier, b: RankedBarrier): number {
  const ap = a.popUnlocked;
  const bp = b.popUnlocked;
  if (ap != null && bp != null && ap !== bp) return bp - ap;
  if (ap != null && bp == null) return -1;
  if (ap == null && bp != null) return 1;
  if (a.nodesUnlocked !== b.nodesUnlocked) return b.nodesUnlocked - a.nodesUnlocked;
  return a.reportId < b.reportId ? -1 : 1;
}

export function optimiseBudget(
  graph: PreparedGraph,
  budgetCount: number,
  poiKind: string,
  profile: MobilityProfile,
  barriers: BarrierInput[],
  maxCost: number = IDEAL_COVERAGE_METRES,
): { chosen: OptimiserStep[]; delta: CoverageFigures; objective: "population" | "nodes" } {
  const before = coverage(graph, poiKind, profile, maxCost, barriers);
  const remaining = openBarriers(barriers).map((barrier) => barrier.id);
  const chosen: OptimiserStep[] = [];
  const picked: string[] = [];
  let current = before;
  let currentNodes = before.coveredNodes;
  const limit = Math.max(0, Math.min(budgetCount, remaining.length));
  for (let step = 1; step <= limit; step++) {
    let best: RankedBarrier | null = null;
    let bestNodes = currentNodes;
    let bestPop = current.pop;
    let bestPop65 = current.pop65;
    for (const id of remaining) {
      if (picked.includes(id)) continue;
      const after = coverage(graph, poiKind, profile, maxCost, barriers, [...picked, id]);
      const candidate: RankedBarrier = {
        reportId: id,
        popUnlocked: current.pop == null || after.pop == null ? null : after.pop - current.pop,
        pop65Unlocked: current.pop65 == null || after.pop65 == null ? null : after.pop65 - current.pop65,
        nodesUnlocked: after.coveredNodes - currentNodes,
      };
      if (!best || compareUnlocked(candidate, best) < 0) {
        best = candidate;
        bestNodes = after.coveredNodes;
        bestPop = after.pop;
        bestPop65 = after.pop65;
      }
    }
    if (!best) break;
    const noPeople = best.popUnlocked == null || best.popUnlocked <= 0;
    if (noPeople && best.nodesUnlocked <= 0) break;
    picked.push(best.reportId);
    chosen.push({
      ...best,
      step,
      cumulativePop: before.pop == null || bestPop == null ? null : bestPop - before.pop,
      cumulativeNodes: bestNodes - before.coveredNodes,
    });
    current = { ...current, pop: bestPop, pop65: bestPop65 };
    currentNodes = bestNodes;
  }
  const after = coverage(graph, poiKind, profile, maxCost, barriers, picked);
  return {
    chosen,
    delta: deltaOf(before, after),
    objective: graph.hasPopulation ? "population" : "nodes",
  };
}

export function equityBreakdown(
  graph: PreparedGraph,
  poiKind: string,
  profile: MobilityProfile,
  barriers: BarrierInput[] = [],
  maxCost: number = IDEAL_COVERAGE_METRES,
): EquityResult {
  if (!graph.hasPop65) {
    return {
      available: false,
      reason: "No 65+ population raster was provided, so the equity view is hidden.",
      zones: [],
    };
  }
  const sources = nodesForPoiKind(graph, poiKind);
  const costs = sources.length === 0
    ? new Float64Array(graph.adj.length).fill(Number.POSITIVE_INFINITY)
    : multiSourceCost(graph, sources, profile, indexBarriers(barriers), new Set());
  const lats = graph.file.nodes.map((node) => node[1]);
  const lat0 = lats.reduce((sum, value) => sum + value, 0) / Math.max(1, lats.length);
  const cos = Math.cos((lat0 * Math.PI) / 180);
  const zones = new Map<string, ZoneEquity>();
  for (const [node, cell] of graph.population) {
    const coord = graph.file.nodes[node];
    if (!coord) continue;
    const x = ((coord[0] * Math.PI) / 180) * cos * 6371000;
    const y = ((coord[1] * Math.PI) / 180) * 6371000;
    const ix = Math.floor(x / 300);
    const iy = Math.floor(y / 300);
    const id = `${ix}:${iy}`;
    const zone = zones.get(id) ?? {
      id,
      pop: 0,
      pop65: 0,
      coveredPop: 0,
      coveragePct: null,
      pop65Share: null,
    };
    zone.pop += cell.pop;
    zone.pop65 = (zone.pop65 ?? 0) + (cell.pop65 ?? 0);
    if (costs[node] <= maxCost) zone.coveredPop += cell.pop;
    zones.set(id, zone);
  }
  const list = [...zones.values()]
    .filter((zone) => zone.pop > 0)
    .map((zone) => ({
      ...zone,
      coveragePct: zone.pop > 0 ? zone.coveredPop / zone.pop : null,
      pop65Share: zone.pop > 0 ? (zone.pop65 ?? 0) / zone.pop : null,
    }))
    .sort((a, b) => b.pop - a.pop);
  return { available: true, reason: null, zones: list };
}
