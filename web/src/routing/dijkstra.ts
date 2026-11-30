import type { GraphEdge, GraphFile, GraphPoi, MobilityProfile } from "../contracts";
import { edgeCost, edgeIsUncertain, type BarrierInput } from "./costs";
import { MinHeap } from "./heap";

export interface PreparedGraph {
  file: GraphFile;
  adj: { to: number; edge: GraphEdge }[][];
  restNodes: Set<number>;
  population: Map<number, { pop: number; pop65: number | null }>;
  hasPopulation: boolean;
  hasPop65: boolean;
}

export function prepareGraph(file: GraphFile): PreparedGraph {
  const adj: { to: number; edge: GraphEdge }[][] = Array.from({ length: file.nodes.length }, () => []);
  for (const edge of file.edges) {
    if (edge.u < 0 || edge.v < 0 || edge.u >= file.nodes.length || edge.v >= file.nodes.length) continue;
    adj[edge.u].push({ to: edge.v, edge });
    adj[edge.v].push({ to: edge.u, edge });
  }
  const restNodes = new Set<number>();
  for (const poi of file.pois) {
    if (poi.kind === "bench" && poi.node >= 0 && poi.node < file.nodes.length) restNodes.add(poi.node);
  }
  const population = new Map<number, { pop: number; pop65: number | null }>();
  let hasPop65 = false;
  for (const cell of file.population) {
    const current = population.get(cell.node) ?? { pop: 0, pop65: cell.pop65 == null ? null : 0 };
    current.pop += cell.pop;
    if (cell.pop65 != null) {
      hasPop65 = true;
      current.pop65 = (current.pop65 ?? 0) + cell.pop65;
    }
    population.set(cell.node, current);
  }
  if (!hasPop65) {
    for (const value of population.values()) value.pop65 = null;
  }
  return {
    file,
    adj,
    restNodes,
    population,
    hasPopulation: file.population.length > 0 && file.population.some((cell) => Number.isFinite(cell.pop)),
    hasPop65,
  };
}

export interface RouteResult {
  found: boolean;
  distanceM: number | null;
  cost: number | null;
  nodeIds: number[];
  edgeIds: string[];
  geometry: [number, number][];
  barriersOnRoute: BarrierInput[];
  restPoints: GraphPoi[];
  uncertainEdgesPct: number;
  includesAvoidedSteps: boolean;
}

interface State {
  node: number;
  distSinceRest: number;
}

const EMPTY_ROUTE: RouteResult = {
  found: false,
  distanceM: null,
  cost: null,
  nodeIds: [],
  edgeIds: [],
  geometry: [],
  barriersOnRoute: [],
  restPoints: [],
  uncertainEdgesPct: 0,
  includesAvoidedSteps: false,
};

function barriersFor(
  edgeId: string,
  byEdge: Map<string, BarrierInput[]>,
  suppress: Set<string>,
): BarrierInput[] {
  const list = byEdge.get(edgeId);
  if (!list) return [];
  if (suppress.size === 0) return list.filter((item) => item.status === "open");
  return list.filter((item) => item.status === "open" && !suppress.has(item.id));
}

export function indexBarriers(barriers: BarrierInput[]): Map<string, BarrierInput[]> {
  const map = new Map<string, BarrierInput[]>();
  for (const barrier of barriers) {
    if (!barrier.edgeId) continue;
    const list = map.get(barrier.edgeId);
    if (list) list.push(barrier);
    else map.set(barrier.edgeId, [barrier]);
  }
  return map;
}

function edgeGeometry(edge: GraphEdge, from: number): [number, number][] {
  const geom = edge.geometry;
  if (!geom || geom.length < 2) return [];
  if (from === edge.u) return geom.map((pair) => [pair[0], pair[1]]);
  return geom.slice().reverse().map((pair) => [pair[0], pair[1]]);
}

function assembleRoute(
  graph: PreparedGraph,
  cameFrom: Map<string, { prev: string; edge: GraphEdge; from: number }>,
  endKey: string,
  end: State,
  cost: number,
  profile: MobilityProfile | null,
  byEdge: Map<string, BarrierInput[]>,
  suppress: Set<string>,
): RouteResult {
  const nodes: number[] = [end.node];
  const edges: GraphEdge[] = [];
  const fromNodes: number[] = [];
  let cursor = endKey;
  while (cameFrom.has(cursor)) {
    const step = cameFrom.get(cursor)!;
    edges.push(step.edge);
    fromNodes.push(step.from);
    nodes.push(step.from);
    cursor = step.prev;
  }
  nodes.reverse();
  edges.reverse();
  fromNodes.reverse();

  let distance = 0;
  let uncertainLen = 0;
  let avoided = false;
  const geometry: [number, number][] = [];
  const barriers: BarrierInput[] = [];
  const seenBarriers = new Set<string>();
  for (let i = 0; i < edges.length; i++) {
    const edge = edges[i];
    distance += edge.len;
    if (edgeIsUncertain(edge)) uncertainLen += edge.len;
    if (profile?.avoidSteps && edge.steps === true) avoided = true;
    const piece = edgeGeometry(edge, fromNodes[i]);
    if (piece.length === 0) {
      const a = graph.file.nodes[fromNodes[i]];
      const b = graph.file.nodes[nodes[i + 1]];
      if (geometry.length === 0) geometry.push([a[0], a[1]]);
      geometry.push([b[0], b[1]]);
    } else {
      for (const coord of piece) {
        const last = geometry[geometry.length - 1];
        if (!last || last[0] !== coord[0] || last[1] !== coord[1]) geometry.push(coord);
      }
    }
    for (const barrier of barriersFor(edge.id, byEdge, suppress)) {
      if (seenBarriers.has(barrier.id)) continue;
      seenBarriers.add(barrier.id);
      barriers.push(barrier);
    }
  }
  const restPoints: GraphPoi[] = [];
  const seenRest = new Set<string>();
  const nodeSet = new Set(nodes);
  for (const poi of graph.file.pois) {
    if (poi.kind !== "bench" || !nodeSet.has(poi.node) || seenRest.has(poi.id)) continue;
    seenRest.add(poi.id);
    restPoints.push(poi);
  }
  return {
    found: true,
    distanceM: distance,
    cost,
    nodeIds: nodes,
    edgeIds: edges.map((edge) => edge.id),
    geometry,
    barriersOnRoute: barriers,
    restPoints,
    uncertainEdgesPct: distance > 0 ? uncertainLen / distance : 0,
    includesAvoidedSteps: avoided,
  };
}

export function shortestPath(
  graph: PreparedGraph,
  from: number,
  to: number,
  options: {
    mode: "length" | "profile";
    profile?: MobilityProfile;
    barriers?: Map<string, BarrierInput[]>;
    suppressIds?: Set<string>;
  },
): RouteResult {
  if (from < 0 || to < 0 || from >= graph.adj.length || to >= graph.adj.length) return EMPTY_ROUTE;
  const profile = options.profile ?? null;
  const useProfile = options.mode === "profile" && profile != null;
  const byEdge = options.barriers ?? new Map<string, BarrierInput[]>();
  const suppress = options.suppressIds ?? new Set<string>();
  const restEvery = useProfile && profile && profile.restEveryM != null && profile.restEveryM > 0 ? profile.restEveryM : null;
  const quantum = restEvery ? Math.max(10, restEvery / 8) : 0;
  const bucketCount = 25;

  const keyOf = (node: number, distSince: number): string => {
    if (restEvery == null) return String(node);
    const bucket = Math.min(bucketCount - 1, Math.floor(distSince / quantum));
    return `${node}:${bucket}`;
  };

  const start: State = { node: from, distSinceRest: 0 };
  const startKey = keyOf(from, 0);
  const best = new Map<string, number>();
  best.set(startKey, 0);
  const cameFrom = new Map<string, { prev: string; edge: GraphEdge; from: number }>();
  const heap = new MinHeap<State>();
  heap.push(0, start);
  const settled = new Set<string>();

  while (heap.size > 0) {
    const next = heap.pop();
    if (!next) break;
    const state = next.value;
    const stateKey = keyOf(state.node, state.distSinceRest);
    if (settled.has(stateKey)) continue;
    if (next.key !== best.get(stateKey)) continue;
    settled.add(stateKey);
    if (state.node === to) {
      return assembleRoute(graph, cameFrom, stateKey, state, next.key, useProfile ? profile : null, byEdge, suppress);
    }
    for (const link of graph.adj[state.node]) {
      const onEdge = useProfile ? barriersFor(link.edge.id, byEdge, suppress) : [];
      const priced = useProfile && profile
        ? edgeCost(link.edge, profile, onEdge, restEvery == null ? null : state.distSinceRest)
        : { cost: link.edge.len, uncertain: false, blocked: false };
      if (!Number.isFinite(priced.cost)) continue;
      const nextDistSince = restEvery == null
        ? 0
        : graph.restNodes.has(link.to)
          ? 0
          : state.distSinceRest + link.edge.len;
      const nextKey = keyOf(link.to, nextDistSince);
      const nextCost = next.key + priced.cost;
      const known = best.get(nextKey);
      if (known != null && known <= nextCost) continue;
      best.set(nextKey, nextCost);
      cameFrom.set(nextKey, { prev: stateKey, edge: link.edge, from: state.node });
      heap.push(nextCost, { node: link.to, distSinceRest: nextDistSince });
    }
  }
  return EMPTY_ROUTE;
}

/** Multi-source Dijkstra. Cost is Infinity when a node was not reached. */
export function multiSourceCost(
  graph: PreparedGraph,
  sources: number[],
  profile: MobilityProfile,
  barriers: Map<string, BarrierInput[]>,
  suppress: Set<string>,
): Float64Array {
  const costs = new Float64Array(graph.adj.length);
  costs.fill(Number.POSITIVE_INFINITY);
  const restEvery = profile.restEveryM != null && profile.restEveryM > 0 ? profile.restEveryM : null;
  const quantum = restEvery ? Math.max(10, restEvery / 8) : 0;
  const bucketCount = 25;
  const keyOf = (node: number, distSince: number): string => {
    if (restEvery == null) return String(node);
    const bucket = Math.min(bucketCount - 1, Math.floor(distSince / quantum));
    return `${node}:${bucket}`;
  };
  const best = new Map<string, number>();
  const heap = new MinHeap<State>();
  for (const source of sources) {
    if (source < 0 || source >= graph.adj.length) continue;
    const state = { node: source, distSinceRest: graph.restNodes.has(source) ? 0 : 0 };
    const key = keyOf(source, 0);
    if ((best.get(key) ?? Infinity) <= 0) continue;
    best.set(key, 0);
    costs[source] = 0;
    heap.push(0, state);
  }
  const settled = new Set<string>();
  while (heap.size > 0) {
    const next = heap.pop();
    if (!next) break;
    const state = next.value;
    const stateKey = keyOf(state.node, state.distSinceRest);
    if (settled.has(stateKey)) continue;
    if (next.key !== best.get(stateKey)) continue;
    settled.add(stateKey);
    if (next.key < costs[state.node]) costs[state.node] = next.key;
    for (const link of graph.adj[state.node]) {
      const priced = edgeCost(link.edge, profile, barriersFor(link.edge.id, barriers, suppress), restEvery == null ? null : state.distSinceRest);
      const nextDistSince = restEvery == null ? 0 : graph.restNodes.has(link.to) ? 0 : state.distSinceRest + link.edge.len;
      const nextKey = keyOf(link.to, nextDistSince);
      const nextCost = next.key + priced.cost;
      const known = best.get(nextKey);
      if (known != null && known <= nextCost) continue;
      best.set(nextKey, nextCost);
      heap.push(nextCost, { node: link.to, distSinceRest: nextDistSince });
    }
  }
  return costs;
}
