import type { GraphFile } from "../contracts";
import type { RouteResult } from "./dijkstra";

export interface SpokenStep {
  text: string;
  distanceM: number | null;
}

function bearing(from: [number, number], to: [number, number]): number {
  const p1 = (from[1] * Math.PI) / 180;
  const p2 = (to[1] * Math.PI) / 180;
  const dl = ((to[0] - from[0]) * Math.PI) / 180;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return (Math.atan2(y, x) * 180) / Math.PI;
}

function turnWord(delta: number): "left" | "right" | "straight" {
  const wrapped = ((delta + 540) % 360) - 180;
  if (wrapped > 35) return "right";
  if (wrapped < -35) return "left";
  return "straight";
}

/** Plain directions from a computed route. Distances are copied from the graph, never estimated by a model. */
export function routeSteps(graph: GraphFile, route: RouteResult): SpokenStep[] {
  if (!route.found || route.nodeIds.length < 2) return [];
  const steps: SpokenStep[] = [];
  let groupDistance = 0;
  let previousBearing: number | null = null;
  let pendingTurn: "left" | "right" | "straight" = "straight";
  const flush = () => {
    if (groupDistance <= 0) return;
    const metres = Math.round(groupDistance);
    const verb = pendingTurn === "straight" ? "Continue" : pendingTurn === "left" ? "Turn left and continue" : "Turn right and continue";
    steps.push({ text: `${verb} for ${metres} metres.`, distanceM: metres });
    groupDistance = 0;
  };
  for (let i = 1; i < route.nodeIds.length; i++) {
    const from = graph.nodes[route.nodeIds[i - 1]];
    const to = graph.nodes[route.nodeIds[i]];
    const edgeId = route.edgeIds[i - 1];
    const edge = graph.edges.find((item) => item.id === edgeId);
    const length = edge?.len ?? 0;
    const nextBearing = bearing(from, to);
    if (previousBearing != null) {
      const turn = turnWord(nextBearing - previousBearing);
      if (turn !== "straight") {
        flush();
        pendingTurn = turn;
      }
    }
    groupDistance += length;
    previousBearing = nextBearing;
  }
  flush();
  if (route.barriersOnRoute.length > 0) {
    steps.push({
      text: `This route still passes ${route.barriersOnRoute.length} reported barrier${route.barriersOnRoute.length === 1 ? "" : "s"}.`,
      distanceM: null,
    });
  }
  if (route.restPoints.length > 0) {
    steps.push({
      text: `${route.restPoints.length} bench${route.restPoints.length === 1 ? "" : "es"} ${route.restPoints.length === 1 ? "is" : "are"} on the way.`,
      distanceM: null,
    });
  }
  steps.push({ text: "You have arrived.", distanceM: null });
  return steps;
}
