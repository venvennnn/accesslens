import type { GraphFile } from "../contracts";

export function metresBetween(lng1: number, lat1: number, lng2: number, lat2: number): number {
  const radius = 6371000;
  const p1 = (lat1 * Math.PI) / 180;
  const p2 = (lat2 * Math.PI) / 180;
  const dp = ((lat2 - lat1) * Math.PI) / 180;
  const dl = ((lng2 - lng1) * Math.PI) / 180;
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * radius * Math.asin(Math.min(1, Math.sqrt(a)));
}

function toLocal(lng: number, lat: number, lat0: number): [number, number] {
  const cos = Math.cos((lat0 * Math.PI) / 180);
  return [((lng * Math.PI) / 180) * cos * 6371000, ((lat * Math.PI) / 180) * 6371000];
}

export function nearestNode(graph: GraphFile, lng: number, lat: number): number {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < graph.nodes.length; i++) {
    const node = graph.nodes[i];
    const d = metresBetween(lng, lat, node[0], node[1]);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

export interface Snap {
  edgeId: string;
  distanceM: number;
  lng: number;
  lat: number;
  node: number;
}

/** Snap a coordinate to the nearest walk edge. Returns null when the graph is empty. */
export function snapToEdge(graph: GraphFile, lng: number, lat: number): Snap | null {
  if (graph.edges.length === 0 || graph.nodes.length === 0) return null;
  const lat0 = graph.nodes[Math.floor(graph.nodes.length / 2)][1];
  const [px, py] = toLocal(lng, lat, lat0);
  let best: Snap | null = null;
  for (const edge of graph.edges) {
    const a = graph.nodes[edge.u];
    const b = graph.nodes[edge.v];
    if (!a || !b) continue;
    const [ax, ay] = toLocal(a[0], a[1], lat0);
    const [bx, by] = toLocal(b[0], b[1], lat0);
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
    const sx = ax + dx * t;
    const sy = ay + dy * t;
    const dist = Math.hypot(px - sx, py - sy);
    if (!best || dist < best.distanceM) {
      const node = t < 0.5 ? edge.u : edge.v;
      const lngS = a[0] + (b[0] - a[0]) * t;
      const latS = a[1] + (b[1] - a[1]) * t;
      best = { edgeId: edge.id, distanceM: dist, lng: lngS, lat: latS, node };
    }
  }
  return best;
}

export function boundsOf(graph: GraphFile): { west: number; south: number; east: number; north: number } | null {
  if (graph.nodes.length === 0) return null;
  let west = Infinity;
  let east = -Infinity;
  let south = Infinity;
  let north = -Infinity;
  for (const [lng, lat] of graph.nodes) {
    west = Math.min(west, lng);
    east = Math.max(east, lng);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }
  return { west, south, east, north };
}

export function centreNode(graph: GraphFile): number {
  const bounds = boundsOf(graph);
  if (!bounds) return 0;
  return nearestNode(graph, (bounds.west + bounds.east) / 2, (bounds.south + bounds.north) / 2);
}
