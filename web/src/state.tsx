import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { FeatureFlags, GraphEdge, GraphFile, GraphPoi, MobilityProfile, Report } from "./contracts";
import { activateRemoteConfig, ensureAnonymousUser, getRemoteSettings, initFirebase, isFirebaseConfigured } from "./firebase/init";
import { cloneProfile, loadProfile, saveProfile } from "./routing/profiles";
import { RoutingClient } from "./routing/client";
import { watchReports } from "./lib/reports";

interface AppValue {
  graph: GraphFile | null;
  graphState: "loading" | "ready" | "missing" | "error";
  reports: Report[];
  reportSource: "firestore" | "device" | "none";
  profile: MobilityProfile;
  setProfile: (profile: MobilityProfile) => void;
  flags: FeatureFlags;
  firebaseConfigured: boolean;
  appCheckReady: boolean;
  uid: string | null;
  routing: RoutingClient | null;
  reloadFlags: () => Promise<void>;
}

const AppContext = createContext<AppValue | null>(null);

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function coerceGraph(value: unknown): GraphFile | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as { meta?: GraphFile["meta"]; nodes?: unknown; edges?: unknown; pois?: unknown; population?: unknown };
  if (!Array.isArray(raw.nodes) || !Array.isArray(raw.edges)) return null;
  const nodes: [number, number][] = [];
  for (const node of raw.nodes) {
    if (!Array.isArray(node) || !isFiniteNumber(node[0]) || !isFiniteNumber(node[1])) return null;
    nodes.push([node[0], node[1]]);
  }
  const edges: GraphEdge[] = [];
  for (const item of raw.edges) {
    if (!item || typeof item !== "object") continue;
    const edge = item as Partial<GraphEdge>;
    if (typeof edge.id !== "string" || !isFiniteNumber(edge.u) || !isFiniteNumber(edge.v) || !isFiniteNumber(edge.len)) continue;
    edges.push({
      id: edge.id,
      u: edge.u,
      v: edge.v,
      len: edge.len,
      grade: isFiniteNumber(edge.grade) ? edge.grade : null,
      highway: typeof edge.highway === "string" ? edge.highway : null,
      surface: typeof edge.surface === "string" ? edge.surface : null,
      footway: typeof edge.footway === "string" ? edge.footway : null,
      crossing: typeof edge.crossing === "boolean" ? edge.crossing : null,
      steps: typeof edge.steps === "boolean" ? edge.steps : null,
      incline: typeof edge.incline === "string" ? edge.incline : null,
      width: typeof edge.width === "string" ? edge.width : null,
      kerb: typeof edge.kerb === "string" ? edge.kerb : null,
      wheelchair: typeof edge.wheelchair === "string" ? edge.wheelchair : null,
      lit: typeof edge.lit === "boolean" ? edge.lit : null,
      geometry: Array.isArray(edge.geometry) ? edge.geometry : undefined,
    });
  }
  const pois: GraphPoi[] = Array.isArray(raw.pois)
    ? raw.pois.flatMap((item) => {
        if (!item || typeof item !== "object") return [];
        const poi = item as Partial<GraphPoi>;
        if (typeof poi.id !== "string" || typeof poi.kind !== "string" || !isFiniteNumber(poi.node)) return [];
        return [{ id: poi.id, kind: poi.kind, name: typeof poi.name === "string" ? poi.name : null, node: poi.node }];
      })
    : [];
  const population = Array.isArray(raw.population)
    ? raw.population.flatMap((item) => {
        if (!item || typeof item !== "object") return [];
        const cell = item as { node?: unknown; pop?: unknown; pop65?: unknown };
        if (!isFiniteNumber(cell.node) || !isFiniteNumber(cell.pop)) return [];
        return [{ node: cell.node, pop: cell.pop, pop65: isFiniteNumber(cell.pop65) ? cell.pop65 : null }];
      })
    : [];
  return {
    meta: raw.meta ?? { area: "unknown", source: "unknown", built: "unknown", crs: "EPSG:4326" },
    nodes,
    edges,
    pois,
    population,
  };
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [graph, setGraph] = useState<GraphFile | null>(null);
  const [graphState, setGraphState] = useState<AppValue["graphState"]>("loading");
  const [reports, setReports] = useState<Report[]>([]);
  const [reportSource, setReportSource] = useState<AppValue["reportSource"]>("none");
  const [profile, setProfileState] = useState<MobilityProfile>(() => cloneProfile(loadProfile()));
  const [flags, setFlags] = useState<FeatureFlags>(getRemoteSettings().flags);
  const [uid, setUid] = useState<string | null>(null);
  const [routing, setRouting] = useState<RoutingClient | null>(null);
  const boot = useRef(initFirebase());

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (boot.current.configured) {
        try {
          const user = await ensureAnonymousUser();
          if (!cancelled) setUid(user?.uid ?? null);
          const remote = await activateRemoteConfig();
          if (!cancelled) setFlags(remote.flags);
        } catch {
          if (!cancelled) setFlags(getRemoteSettings().flags);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const stop = watchReports((next, source) => {
      setReports(next);
      setReportSource(source);
    });
    return stop;
  }, [boot.current.configured]);

  useEffect(() => {
    let cancelled = false;
    void fetch("/data/graph.json")
      .then(async (response) => {
        if (!response.ok) {
          if (!cancelled) setGraphState("missing");
          return;
        }
        const payload: unknown = await response.json();
        const next = coerceGraph(payload);
        if (!next || next.nodes.length === 0) {
          if (!cancelled) setGraphState("error");
          return;
        }
        if (!cancelled) {
          setGraph(next);
          setGraphState("ready");
        }
      })
      .catch(() => {
        if (!cancelled) setGraphState("missing");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!graph) return;
    const client = new RoutingClient();
    setRouting(client);
    void client.load(graph).catch(() => setRouting(null));
    return () => {
      client.close();
      setRouting(null);
    };
  }, [graph]);

  const setProfile = (next: MobilityProfile) => {
    const copy = cloneProfile(next);
    saveProfile(copy);
    setProfileState(copy);
  };

  const value = useMemo<AppValue>(() => ({
    graph,
    graphState,
    reports,
    reportSource,
    profile,
    setProfile,
    flags,
    firebaseConfigured: isFirebaseConfigured(),
    appCheckReady: boot.current.appCheckReady,
    uid,
    routing,
    reloadFlags: async () => {
      const remote = await activateRemoteConfig();
      setFlags(remote.flags);
    },
  }), [graph, graphState, reports, reportSource, profile, flags, uid, routing]);

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppValue {
  const value = useContext(AppContext);
  if (!value) throw new Error("useApp must be used inside AppProvider");
  return value;
}
