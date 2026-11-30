import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { BARRIER_LABELS, posterior, type Report } from "../contracts";
import { Header } from "../components/Header";
import { MapView, type RouteLine } from "../components/MapView";
import { formatMetres, formatPercent, formatSigned, formatPp } from "../lib/format";
import { useI18n } from "../i18n";
import { centreNode, metresBetween } from "../routing/geo";
import { PROFILES } from "../routing/profiles";
import { useApp } from "../state";
import type { CoverageFigures } from "../contracts";
import type { BarrierInput } from "../routing/costs";

function inputs(reports: Report[]): BarrierInput[] {
  return reports.map((report) => ({
    id: report.id,
    edgeId: report.edgeId,
    barrierType: report.barrierType,
    severity: report.severity,
    alpha: report.alpha,
    beta: report.beta,
    status: report.status,
  }));
}

export function Landing() {
  const { t } = useI18n();
  const { graph, graphState, routing, reports } = useApp();
  const [lines, setLines] = useState<RouteLine[]>([]);
  const [summary, setSummary] = useState<{ shortest: string; accessible: string; shortestDetail: string; accessibleDetail: string; uncertain: boolean } | null>(null);
  const [sim, setSim] = useState<{ report: Report; delta: CoverageFigures } | null>(null);
  const profile = PROFILES.wheelchair;

  useEffect(() => {
    if (!graph || !routing) return;
    const clinics = graph.pois.filter((poi) => poi.kind === "clinic" || poi.kind === "hospital" || poi.kind === "doctors");
    if (clinics.length === 0) return;
    const from = centreNode(graph);
    const origin = graph.nodes[from];
    const clinic = clinics.slice().sort((a, b) => {
      const aNode = graph.nodes[a.node];
      const bNode = graph.nodes[b.node];
      const aDist = aNode ? metresBetween(origin[0], origin[1], aNode[0], aNode[1]) : Infinity;
      const bDist = bNode ? metresBetween(origin[0], origin[1], bNode[0], bNode[1]) : Infinity;
      return aDist - bDist;
    })[0];
    let cancelled = false;
    void routing.routes(from, clinic.node, profile, inputs(reports)).then((pair) => {
      if (cancelled) return;
      setLines([
        { id: "shortest", coordinates: pair.shortest.geometry, color: "#2B6CB0", width: 5, dashed: true },
        { id: "accessible", coordinates: pair.accessible.geometry, color: "#E07B00", width: 8, dashed: false },
      ]);
      setSummary({
        shortest: formatMetres(pair.shortest.distanceM),
        accessible: formatMetres(pair.accessible.distanceM),
        shortestDetail: pair.shortest.found
          ? `${pair.shortest.barriersOnRoute.length} barriers · ${pair.shortest.restPoints.length} benches`
          : "No street path in the loaded graph",
        accessibleDetail: pair.accessible.found
          ? `${pair.accessible.includesAvoidedSteps ? "Includes steps" : "Step-aware"} · ${pair.accessible.restPoints.length} benches`
          : "No street path in the loaded graph",
        uncertain: (pair.accessible.uncertainEdgesPct ?? 0) > 0 || (pair.shortest.uncertainEdgesPct ?? 0) > 0,
      });
    }).catch(() => {
      if (!cancelled) setSummary(null);
    });
    return () => {
      cancelled = true;
    };
  }, [graph, routing, reports, profile]);

  useEffect(() => {
    if (!routing) return;
    const open = reports.filter((report) => report.status === "open");
    const target = open.slice().sort((a, b) => (posterior(b.alpha, b.beta) ?? 0) - (posterior(a.alpha, a.beta) ?? 0))[0];
    if (!target) {
      setSim(null);
      return;
    }
    let cancelled = false;
    void routing.simulate([target.id], "clinic", profile, inputs(reports)).then((result) => {
      if (!cancelled) setSim({ report: target, delta: result.delta });
    }).catch(() => {
      if (!cancelled) setSim(null);
    });
    return () => {
      cancelled = true;
    };
  }, [routing, reports, profile]);

  const live = graphState === "ready" && lines.length > 0;
  return (
    <>
      <Header landing />
      <main id="content">
        <section className="wrap" style={{ display: "flex", flexWrap: "wrap", gap: 48, alignItems: "center", paddingTop: 24, paddingBottom: 80 }}>
          <div style={{ flex: "1 1 420px" }}>
            <p className="pill" style={{ background: "var(--shortest-tint)", color: "var(--shortest)" }}>
              <span style={{ width: 8, height: 8, borderRadius: 99, background: "var(--accessible)" }} />
              Accessibility intelligence · Hybrid AI
            </p>
            <h1 style={{ fontSize: "clamp(44px, 5.6vw, 80px)", margin: "24px 0 0" }}>
              A destination is only nearby if <span style={{ color: "var(--accessible)" }}>everyone</span> can reach it.
            </h1>
            <p style={{ fontSize: 19, color: "var(--text)", maxWidth: 520 }}>
              AccessLens maps the broken kerbs, missing ramps and steep slopes that ordinary maps ignore. Citizens report them with private, on-device AI. Everyone gets routes that fit how they move. Planners see what to fix first.
            </p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 16, marginTop: 28 }}>
              <Link className="btn btn-primary" to="/app">{t("reportBarrier")}</Link>
              <Link className="btn btn-secondary" to="/planner">{t("openPlanner")}</Link>
            </div>
          </div>
          <figure style={{ flex: "1.2 1 560px", margin: 0 }}>
            {graph ? (
              <MapView graph={graph} routes={lines} reports={reports} showBarriers showRest is3d maxGrade={profile.maxGrade} />
            ) : (
              <Illustrative />
            )}
            <figcaption style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 16, marginTop: 16 }}>
              <div className="card" style={{ padding: 16, boxShadow: "0 10px 24px rgba(16,32,31,.05)" }}>
                <div className="mono" style={{ color: "var(--shortest)" }}>{t("shortest")}</div>
                <div className="display" style={{ fontSize: 26, fontWeight: 600 }}>{summary?.shortest ?? "—"}</div>
                <div className="muted">{summary?.shortestDetail ?? "Waiting for the street graph"}</div>
              </div>
              <div className="card" style={{ padding: 16, border: "2px solid var(--accessible)" }}>
                <div className="mono" style={{ color: "var(--accessible-text)" }}>{t("accessible")}</div>
                <div className="display" style={{ fontSize: 26, fontWeight: 600 }}>{summary?.accessible ?? "—"}</div>
                <div className="muted">{summary?.accessibleDetail ?? "Waiting for the street graph"}</div>
              </div>
              <p className="mono" style={{ gridColumn: "1 / -1", color: "var(--muted)" }}>
                {live
                  ? summary?.uncertain
                    ? "Some of this route has no accessibility data. Routes are computed from the loaded OpenStreetMap graph."
                    : "Routes computed from the loaded OpenStreetMap graph. Not a stock illustration."
                  : "Illustrative routes. Real routes appear when graph.json has been built."}
              </p>
            </figcaption>
          </figure>
        </section>

        <section style={{ background: "var(--surface)", borderTop: "1px solid var(--border)", borderBottom: "1px solid var(--border)" }}>
          <div className="wrap" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 24, padding: "80px 32px" }}>
            <p className="display" style={{ fontSize: 36, margin: 0 }}>Maps measure distance.<br /><span style={{ color: "var(--shortest)" }}>People live effort.</span></p>
            {[
              ["01 · Hidden", "A missing ramp, a pavement that breaks into rubble, a crossing with no signal — none of it appears on a navigation app."],
              ["02 · Changing", "Construction, parked bikes, a flooded drain. Barriers appear and vanish faster than any professional survey can keep up."],
              ["03 · Personal", "A slope that's fine on foot stops a wheelchair. A long stretch without a bench stops someone who needs to rest."],
            ].map(([kicker, body]) => (
              <article key={kicker} className="card" style={{ padding: 26, boxShadow: "0 3px 0 var(--border), 0 18px 30px rgba(16,32,31,.06)" }}>
                <p className="mono" style={{ color: "var(--accessible-text)" }}>{kicker}</p>
                <p style={{ color: "var(--text)" }}>{body}</p>
              </article>
            ))}
          </div>
        </section>

        <section id="how" className="wrap" style={{ padding: "96px 32px" }}>
          <p className="mono" style={{ color: "var(--shortest)" }}>How it works</p>
          <h2 style={{ fontSize: "clamp(36px, 4vw, 56px)", maxWidth: 760 }}>From one photo to a city that knows where it fails people.</h2>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 24 }}>
            <article className="card" style={{ padding: 28 }}>
              <span className="pill badge-device">On-device</span>
              <h3 style={{ fontFamily: "var(--font-display)", fontSize: 26 }}>1 · Snap it, say it</h3>
              <p style={{ color: "var(--text)" }}>Take a photo or describe the barrier out loud. Gemini Nano turns it into a structured report on your phone — type, severity, and what it could not be sure about.</p>
            </article>
            <article className="card" style={{ padding: 28 }}>
              <span className="pill badge-cloud">Cloud</span>
              <h3 style={{ fontFamily: "var(--font-display)", fontSize: 26 }}>2 · The map learns</h3>
              <p style={{ color: "var(--text)" }}>Reports merge into a shared map. Neighbours confirm whether a barrier is still there, and its confidence rises or fades with the evidence.</p>
            </article>
            <article className="card" style={{ padding: 28 }}>
              <span className="pill badge-device">On-device</span>
              <h3 style={{ fontFamily: "var(--font-display)", fontSize: 26 }}>3 · Routes that fit you</h3>
              <p style={{ color: "var(--text)" }}>Tell it how you move. Your route avoids what stops you, and spoken directions can run from the on-device model when the network is off.</p>
            </article>
          </div>
        </section>

        <section id="hybrid" style={{ background: "var(--accessible-tint-2)", borderTop: "1px solid #f6e2c4", borderBottom: "1px solid #f6e2c4" }}>
          <div className="wrap" style={{ display: "flex", flexWrap: "wrap", gap: 48, alignItems: "center", padding: "96px 32px" }}>
            <div style={{ flex: "1 1 420px" }}>
              <p className="mono" style={{ color: "var(--accessible-text)" }}>Private by design</p>
              <h2 style={{ fontSize: "clamp(40px, 5vw, 64px)" }}>Your photo never has to leave your phone.</h2>
              <p style={{ fontSize: 19, color: "var(--text)", maxWidth: 520 }}>Street photos catch faces, number plates and front doors. AccessLens reads them on your device and shares only the structured report unless you opt in to a blurred photo. Your mobility needs stay on your phone. When a device cannot run the model, the same request falls back to the cloud.</p>
            </div>
            <div className="tilt" style={{ flex: "1 1 460px", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 16 }}>
              <div className="card" style={{ padding: 24, boxShadow: "0 6px 0 #f6c789, 0 30px 50px rgba(168,90,0,.14)" }}>
                <p className="mono" style={{ color: "var(--accessible-text)" }}>On your device</p>
                <ul>
                  <li>Reading the photo</li>
                  <li>Turning speech into a report</li>
                  <li>Blurring faces before an optional upload</li>
                  <li>Your mobility profile</li>
                  <li>Spoken directions</li>
                </ul>
              </div>
              <div className="card" style={{ padding: 24, boxShadow: "0 6px 0 #bfd5ee, 0 30px 50px rgba(43,108,176,.12)" }}>
                <p className="mono" style={{ color: "var(--shortest)" }}>In the cloud</p>
                <ul>
                  <li>Merging duplicate reports</li>
                  <li>Answering planners' questions</li>
                  <li>Drafting repair requests</li>
                  <li>Fallback when Nano is not there</li>
                </ul>
              </div>
            </div>
          </div>
        </section>

        <section className="wrap" style={{ padding: "96px 32px" }}>
          <h2 style={{ fontSize: "clamp(36px, 4vw, 56px)" }}>Same street. <span style={{ color: "var(--shortest)" }}>Different journey.</span></h2>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 16 }}>
            {[
              ["Wheelchair", "Step-free first. Gentle slopes. Kerb ramps at every crossing."],
              ["Walking aid", "Smooth surfaces, manageable gradients, nothing to step over."],
              ["Older walkers", "Shorter stretches with benches along the way."],
              ["Pram & buggy", "Wide footpaths, dropped kerbs, no stairs to carry it up."],
              ["Low vision", "Signalled crossings and clear spoken guidance at each turn."],
            ].map(([title, body]) => (
              <article key={title} className="card" style={{ padding: 22, boxShadow: "0 4px 0 var(--lift)" }}>
                <h3 style={{ fontFamily: "var(--font-display)", fontSize: 22, margin: "0 0 8px" }}>{title}</h3>
                <p className="muted" style={{ margin: 0 }}>{body}</p>
              </article>
            ))}
          </div>
        </section>

        <section id="planners" style={{ background: "var(--surface)", borderTop: "1px solid var(--border)" }}>
          <div className="wrap" style={{ display: "flex", flexWrap: "wrap", gap: 48, alignItems: "center", padding: "96px 32px" }}>
            <div style={{ flex: "1 1 400px" }}>
              <p className="mono" style={{ color: "var(--shortest)" }}>For planners</p>
              <h2 style={{ fontSize: "clamp(36px, 4vw, 56px)" }}>Fix one ramp. See who it reaches.</h2>
              <p style={{ color: "var(--text)" }}>Choose a barrier and AccessLens recalculates coverage from the walking network. Every number is computed. If population data was not provided, the figure stays unknown.</p>
              <ul>
                <li>Intervention simulator</li>
                <li>Budget optimiser</li>
                <li>Equity view, hidden when 65+ data is missing</li>
                <li>Repair requests drafted from the evidence</li>
              </ul>
            </div>
            <div className="card tilt-sim" style={{ flex: "1 1 460px", padding: 24, display: "flex", flexDirection: "column", gap: 16 }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                <strong style={{ fontFamily: "var(--font-display)", fontSize: 20 }}>Simulator</strong>
                <span className="mono" style={{ color: "var(--muted)" }}>{graph?.meta.area ?? "Pilot area · unknown"}</span>
              </div>
              <div style={{ background: "var(--surface)", borderRadius: 18, padding: 16 }}>
                <strong>{sim ? BARRIER_LABELS[sim.report.barrierType] : "No reports yet"}</strong>
                <div className="muted">
                  {sim
                    ? `Posterior ${formatPercent(posterior(sim.report.alpha, sim.report.beta))} · ${sim.report.alpha + sim.report.beta - 3} verifications beyond the prior`
                    : "Figures stay blank until someone files a real report."}
                </div>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 10 }}>
                <div className="stat"><span className="mono">Residents</span><b style={{ color: "var(--accessible-text)" }}>{formatSigned(sim?.delta.pop)}</b></div>
                <div className="stat"><span className="mono">Aged 65+</span><b style={{ color: "var(--accessible-text)" }}>{formatSigned(sim?.delta.pop65)}</b></div>
                <div className="stat"><span className="mono">Coverage</span><b style={{ color: "var(--shortest)" }}>{formatPp(sim?.delta.pct)}</b></div>
              </div>
              <p className="mono" style={{ color: "var(--muted)" }}>
                {graph?.population.length
                  ? "Computed from OpenStreetMap and the population raster supplied to the pipeline. Aged 65+ is hidden when that raster is absent."
                  : "Population is unknown until a WorldPop raster is passed to the pipeline. No number is filled in."}
              </p>
              <Link className="btn btn-primary" to="/planner">Open the planner</Link>
            </div>
          </div>
        </section>

        <section id="demo" className="wrap" style={{ textAlign: "center", padding: "96px 32px" }}>
          <h2 style={{ fontSize: "clamp(40px, 5vw, 72px)" }}>Judge a city by who can <span style={{ color: "var(--accessible)" }}>reach</span> it.</h2>
          <p style={{ color: "var(--text)", fontSize: 19 }}>Open the demo in desktop Chrome to run it on-device, or on a phone to see the cloud fallback.</p>
          <div style={{ display: "flex", gap: 16, justifyContent: "center", flexWrap: "wrap" }}>
            <Link className="btn btn-primary" to="/app">{t("tryDemo")}</Link>
            <a className="btn btn-secondary" href="https://github.com/venvennnn/accesslens">View the code</a>
          </div>
        </section>
      </main>
      <footer style={{ borderTop: "1px solid var(--border)" }}>
        <div className="wrap" style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", padding: "28px 32px", color: "var(--muted)", fontSize: 14 }}>
          <span>AccessLens · Map data © OpenStreetMap contributors · Tiles © OpenFreeMap · Firebase AI Logic · #BuildHybridAI 2026</span>
          <span><Link to="/smoke">AI smoke test</Link> · Apache-2.0</span>
        </div>
      </footer>
    </>
  );
}

function Illustrative() {
  return (
    <div className="card" style={{ minHeight: 420, padding: 28, background: "linear-gradient(180deg, #F7FAF9, #EAF1EF)", display: "grid", placeItems: "center" }}>
      <svg viewBox="0 0 360 220" width="100%" role="img" aria-label="Illustrative city map. Real routes load with the street graph.">
        <rect width="360" height="220" rx="18" fill="#EEF2F1" />
        <path d="M40 150 L120 110 L180 140 L250 90 L320 120" fill="none" stroke="#fff" strokeWidth="14" strokeLinecap="round" />
        <path d="M40 150 L120 110 L180 140 L250 90 L320 120" fill="none" stroke="#2B6CB0" strokeWidth="5" strokeDasharray="8 7" strokeLinecap="round" />
        <path d="M40 150 L70 180 L160 170 L240 190 L320 120" fill="none" stroke="#fff" strokeWidth="16" strokeLinecap="round" />
        <path d="M40 150 L70 180 L160 170 L240 190 L320 120" fill="none" stroke="#E07B00" strokeWidth="7" strokeLinecap="round" />
        <circle cx="140" cy="120" r="10" fill="#fff" stroke="#C2410C" strokeWidth="3" />
        <path d="M136 116 L144 124 M144 116 L136 124" stroke="#C2410C" strokeWidth="2" />
        <circle cx="230" cy="176" r="10" fill="#fff" stroke="#0F766E" strokeWidth="3" />
      </svg>
    </div>
  );
}
