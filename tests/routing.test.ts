import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BARRIER_WEIGHTS, SEVERITY_MULT, type GraphFile, type MobilityProfile } from "../web/src/contracts";
import { barrierPenalty, edgeCost, gradeFactor, presenceProbability, surfaceFactor, type BarrierInput } from "../web/src/routing/costs";
import { coverage, equityBreakdown, optimiseBudget, simulateFixes, topBlockingBarriers } from "../web/src/routing/coverage";
import { prepareGraph, shortestPath } from "../web/src/routing/dijkstra";
import { MinHeap } from "../web/src/routing/heap";

const graph = prepareGraph(JSON.parse(readFileSync(new URL("./fixtures/tiny-graph.json", import.meta.url), "utf8")) as GraphFile);

const wheelchair: MobilityProfile = {
  name: "wheelchair",
  avoidSteps: true,
  maxGrade: 0.05,
  restEveryM: null,
  surfaceSensitivity: 0.9,
  barrierSensitivity: { missing_ramp: 1 },
  speedMps: 0.9,
};

const plain: MobilityProfile = {
  name: "default",
  avoidSteps: false,
  maxGrade: 0.2,
  restEveryM: null,
  surfaceSensitivity: 0,
  barrierSensitivity: {},
  speedMps: 1.2,
};

function barrier(partial: Partial<BarrierInput> & Pick<BarrierInput, "id" | "edgeId">): BarrierInput {
  return {
    barrierType: "missing_ramp",
    severity: "blocking",
    alpha: 2,
    beta: 1,
    status: "open",
    ...partial,
  };
}

describe("min heap", () => {
  it("pops the smallest key first", () => {
    const heap = new MinHeap<string>();
    heap.push(5, "b");
    heap.push(1, "a");
    heap.push(3, "c");
    expect(heap.pop()?.value).toBe("a");
    expect(heap.pop()?.value).toBe("c");
    expect(heap.pop()?.value).toBe("b");
  });
});

describe("edge costs", () => {
  it("penalises unknown grade and unknown surface instead of treating them as accessible", () => {
    const edge = graph.file.edges.find((item) => item.id === "1_3_0");
    expect(edge).toBeTruthy();
    const priced = edgeCost(edge!, plain, [], null);
    expect(surfaceFactor(null, 0).uncertain).toBe(true);
    expect(gradeFactor(null, 0.2).mult).toBeCloseTo(1.15);
    expect(priced.uncertain).toBe(true);
    expect(priced.cost).toBeGreaterThan(edge!.len);
  });

  it("multiplies grade above the profile maximum by 20", () => {
    const factor = gradeFactor(0.1, 0.05);
    expect(factor.mult).toBe(20);
    expect(factor.uncertain).toBe(false);
  });

  it("uses the Beta(2,1) posterior and the shared severity weight", () => {
    expect(presenceProbability(2, 1)).toBeCloseTo(2 / 3);
    const item = barrier({ id: "r1", edgeId: "1_3_0" });
    const expected = BARRIER_WEIGHTS.missing_ramp * SEVERITY_MULT.blocking * (2 / 3) * 400;
    expect(barrierPenalty(item, plain)).toBeCloseTo(expected);
  });

  it("adds a blocking penalty for steps when the profile avoids them", () => {
    const edge = graph.file.edges.find((item) => item.id === "0_2_0")!;
    const priced = edgeCost(edge, wheelchair, [], null);
    expect(priced.blocked).toBe(true);
    expect(priced.cost).toBeGreaterThan(100_000);
  });
});

describe("dijkstra", () => {
  it("finds the shorter of two positive-length paths", () => {
    const route = shortestPath(graph, 0, 3, { mode: "length" });
    expect(route.found).toBe(true);
    expect(route.distanceM).toBe(500);
    expect(route.edgeIds).toEqual(["0_1_0", "1_3_0"]);
  });

  it("walks around steps for a wheelchair profile", () => {
    const route = shortestPath(graph, 0, 2, { mode: "profile", profile: wheelchair });
    expect(route.found).toBe(true);
    expect(route.edgeIds).not.toContain("0_2_0");
    expect(route.includesAvoidedSteps).toBe(false);
  });

  it("reports the share of length whose surface or grade is unknown", () => {
    const direct = shortestPath(graph, 1, 3, { mode: "length" });
    expect(direct.uncertainEdgesPct).toBe(1);
    const known = shortestPath(graph, 0, 1, { mode: "length" });
    expect(known.uncertainEdgesPct).toBe(0);
  });
});

describe("coverage and the greedy optimiser", () => {
  const ramp = barrier({ id: "ramp", edgeId: "1_3_0" });

  it("returns null population when the graph has no population cells", () => {
    const empty = prepareGraph({ ...graph.file, population: [] });
    const result = coverage(empty, "clinic", plain, 800, []);
    expect(result.pop).toBeNull();
    expect(result.pop65).toBeNull();
    expect(result.pct).toBeNull();
  });

  it("unlocks residents when the blocking barrier is removed", () => {
    const before = coverage(graph, "clinic", plain, 700, [ramp]);
    const fixed = simulateFixes(graph, ["ramp"], "clinic", plain, [ramp], 700);
    expect(before.pop).not.toBeNull();
    expect(fixed.delta.pop).not.toBeNull();
    expect(fixed.delta.pop as number).toBeGreaterThan(0);
    expect(fixed.after.pop).toBe((before.pop ?? 0) + (fixed.delta.pop ?? 0));
  });

  it("ranks the barrier that unlocks people first and lets the optimiser pick it", () => {
    const quiet = barrier({ id: "quiet", edgeId: "0_4_0", severity: "low", barrierType: "other" });
    const ranked = topBlockingBarriers(graph, "clinic", plain, 2, [ramp, quiet], 700);
    expect(ranked[0]?.reportId).toBe("ramp");
    expect(ranked[0]?.popUnlocked).toBeGreaterThan(0);
    const plan = optimiseBudget(graph, 1, "clinic", plain, [ramp, quiet], 700);
    expect(plan.chosen[0]?.reportId).toBe("ramp");
    expect(plan.delta.pop).toBeGreaterThan(0);
    expect(plan.objective).toBe("population");
  });

  it("hides the equity breakdown when pop65 is entirely null", () => {
    const noAge = prepareGraph({
      ...graph.file,
      population: graph.file.population.map((cell) => ({ ...cell, pop65: null })),
    });
    const equity = equityBreakdown(noAge, "clinic", plain, [], 700);
    expect(equity.available).toBe(false);
    expect(equity.zones).toEqual([]);
    expect(equity.reason).toMatch(/65\+/);
  });
});
