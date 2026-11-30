import type { GraphFile, MobilityProfile } from "../contracts";
import type { BarrierInput } from "./costs";
import type { EquityResult, OptimiserStep, RankedBarrier } from "./coverage";
import type { RouteResult } from "./dijkstra";
import type { CoverageFigures } from "../contracts";

export interface RoutePair {
  shortest: RouteResult;
  accessible: RouteResult;
}

type Pending = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
};

export class RoutingClient {
  private worker: Worker | null = null;
  private seq = 1;
  private readonly pending = new Map<number, Pending>();
  private ready: Promise<void> = Promise.resolve();

  close(): void {
    this.worker?.terminate();
    this.worker = null;
    for (const pending of this.pending.values()) pending.reject(new Error("Routing worker stopped."));
    this.pending.clear();
  }

  constructor() {
    if (typeof Worker === "undefined") return;
    this.worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    this.worker.onmessage = (event: MessageEvent<{ id: number; ok: boolean; result?: unknown; error?: string }>) => {
      const pending = this.pending.get(event.data.id);
      if (!pending) return;
      this.pending.delete(event.data.id);
      if (event.data.ok) pending.resolve(event.data.result);
      else pending.reject(new Error(event.data.error ?? "Routing failed"));
    };
  }

  load(graph: GraphFile): Promise<void> {
    this.ready = this.call("init", { graph }).then(() => undefined);
    return this.ready;
  }

  async routes(from: number, to: number, profile: MobilityProfile, barriers: BarrierInput[]): Promise<RoutePair> {
    await this.ready;
    return this.call("routes", { from, to, profile, barriers }) as Promise<RoutePair>;
  }

  async coverage(poiKind: string, profile: MobilityProfile, barriers: BarrierInput[], maxCost?: number, suppressIds?: string[]) {
    await this.ready;
    return this.call("coverage", { poiKind, profile, barriers, maxCost, suppressIds }) as Promise<
      CoverageFigures & { coveredNodes: number; totalNodes: number }
    >;
  }

  async simulate(reportIds: string[], poiKind: string, profile: MobilityProfile, barriers: BarrierInput[], maxCost?: number) {
    await this.ready;
    return this.call("simulate", { reportIds, poiKind, profile, barriers, maxCost }) as Promise<{
      before: CoverageFigures;
      after: CoverageFigures;
      delta: CoverageFigures;
    }>;
  }

  async top(poiKind: string, profile: MobilityProfile, k: number, barriers: BarrierInput[], maxCost?: number) {
    await this.ready;
    return this.call("top", { poiKind, profile, k, barriers, maxCost }) as Promise<RankedBarrier[]>;
  }

  async optimise(budgetCount: number, poiKind: string, profile: MobilityProfile, barriers: BarrierInput[], maxCost?: number) {
    await this.ready;
    return this.call("optimise", { budgetCount, poiKind, profile, barriers, maxCost }) as Promise<{
      chosen: OptimiserStep[];
      delta: CoverageFigures;
      objective: "population" | "nodes";
    }>;
  }

  async equity(poiKind: string, profile: MobilityProfile, barriers: BarrierInput[], maxCost?: number) {
    await this.ready;
    return this.call("equity", { poiKind, profile, barriers, maxCost }) as Promise<EquityResult>;
  }

  private call(op: string, payload: Record<string, unknown>): Promise<unknown> {
    if (!this.worker) return Promise.reject(new Error("Web Workers are not available in this browser."));
    const id = this.seq++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker?.postMessage({ id, op, ...payload });
    });
  }
}
