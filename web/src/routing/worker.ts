/// <reference lib="webworker" />
import type { GraphFile, MobilityProfile } from "../contracts";
import type { BarrierInput } from "./costs";
import { coverage, equityBreakdown, optimiseBudget, simulateFixes, topBlockingBarriers } from "./coverage";
import { indexBarriers, prepareGraph, shortestPath, type PreparedGraph } from "./dijkstra";

interface RequestBase {
  id: number;
}

type Request =
  | (RequestBase & { op: "init"; graph: GraphFile })
  | (RequestBase & {
      op: "routes";
      from: number;
      to: number;
      profile: MobilityProfile;
      barriers: BarrierInput[];
    })
  | (RequestBase & {
      op: "coverage";
      poiKind: string;
      profile: MobilityProfile;
      maxCost?: number;
      barriers: BarrierInput[];
      suppressIds?: string[];
    })
  | (RequestBase & {
      op: "simulate";
      reportIds: string[];
      poiKind: string;
      profile: MobilityProfile;
      barriers: BarrierInput[];
      maxCost?: number;
    })
  | (RequestBase & {
      op: "top";
      poiKind: string;
      profile: MobilityProfile;
      k: number;
      barriers: BarrierInput[];
      maxCost?: number;
    })
  | (RequestBase & {
      op: "optimise";
      budgetCount: number;
      poiKind: string;
      profile: MobilityProfile;
      barriers: BarrierInput[];
      maxCost?: number;
    })
  | (RequestBase & {
      op: "equity";
      poiKind: string;
      profile: MobilityProfile;
      barriers: BarrierInput[];
      maxCost?: number;
    });

let prepared: PreparedGraph | null = null;

function reply(id: number, result: unknown): void {
  postMessage({ id, ok: true, result });
}

function fail(id: number, error: string): void {
  postMessage({ id, ok: false, error });
}

self.onmessage = (event: MessageEvent<Request>) => {
  const message = event.data;
  try {
    if (message.op === "init") {
      prepared = prepareGraph(message.graph);
      reply(message.id, { nodes: prepared.file.nodes.length, edges: prepared.file.edges.length });
      return;
    }
    if (!prepared) {
      fail(message.id, "Graph is not loaded in the routing worker.");
      return;
    }
    if (message.op === "routes") {
      const barriers = indexBarriers(message.barriers);
      const shortest = shortestPath(prepared, message.from, message.to, { mode: "length", barriers });
      const accessible = shortestPath(prepared, message.from, message.to, {
        mode: "profile",
        profile: message.profile,
        barriers,
      });
      reply(message.id, { shortest, accessible });
      return;
    }
    if (message.op === "coverage") {
      reply(message.id, coverage(prepared, message.poiKind, message.profile, message.maxCost, message.barriers, message.suppressIds));
      return;
    }
    if (message.op === "simulate") {
      reply(message.id, simulateFixes(prepared, message.reportIds, message.poiKind, message.profile, message.barriers, message.maxCost));
      return;
    }
    if (message.op === "top") {
      reply(message.id, topBlockingBarriers(prepared, message.poiKind, message.profile, message.k, message.barriers, message.maxCost));
      return;
    }
    if (message.op === "optimise") {
      reply(message.id, optimiseBudget(prepared, message.budgetCount, message.poiKind, message.profile, message.barriers, message.maxCost));
      return;
    }
    reply(message.id, equityBreakdown(prepared, message.poiKind, message.profile, message.barriers, message.maxCost));
  } catch (error) {
    fail(message.id, error instanceof Error ? error.message : "Routing worker failed");
  }
};
