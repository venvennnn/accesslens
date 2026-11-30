import { useMemo, useState } from "react";
import { BARRIER_LABELS, posterior, type Report } from "../contracts";
import { askTheMap, type AskResult } from "../ai/cloud";
import { runHybrid } from "../ai/hybrid";
import { MERGE_PROMPT, WORK_ORDER_PROMPT } from "../ai/prompts";
import { Header } from "../components/Header";
import { InferenceBadge } from "../components/ui";
import { MapView } from "../components/MapView";
import { useI18n } from "../i18n";
import { clusterReports } from "../lib/cluster";
import { formatCount, formatPercent, formatPp, formatSigned } from "../lib/format";
import { updateReportFields } from "../lib/reports";
import { executePlannerTool } from "../planner/tools";
import type { BarrierInput } from "../routing/costs";
import type { CoverageFigures } from "../contracts";
import { prepareGraph } from "../routing/dijkstra";
import { PROFILES, cloneProfile } from "../routing/profiles";
import { useApp } from "../state";

type Tab = "simulate" | "budget" | "equity" | "ask" | "order" | "clusters";

function toInputs(reports: Report[]): BarrierInput[] {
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

export function Planner() {
  const { t } = useI18n();
  const { graph, reports, routing, flags, profile, setProfile } = useApp();
  const [tab, setTab] = useState<Tab>("simulate");
  const [picked, setPicked] = useState<string[]>([]);
  const [sim, setSim] = useState<{ before: CoverageFigures; after: CoverageFigures; delta: CoverageFigures } | null>(null);
  const [budget, setBudget] = useState(3);
  const [plan, setPlan] = useState<Awaited<ReturnType<NonNullable<typeof routing>["optimise"]>> | null>(null);
  const [equity, setEquity] = useState<Awaited<ReturnType<NonNullable<typeof routing>["equity"]>> | null>(null);
  const [question, setQuestion] = useState("Which barriers keep the most people from a clinic?");
  const [answer, setAnswer] = useState<AskResult | null>(null);
  const [letter, setLetter] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showChosen, setShowChosen] = useState(false);
  const prepared = useMemo(() => (graph ? prepareGraph(graph) : null), [graph]);
  const clusters = useMemo(() => clusterReports(reports), [reports]);
  const open = reports.filter((report) => report.status === "open");
  const highlight = showChosen ? plan?.chosen.map((step) => reports.find((report) => report.id === step.reportId)?.edgeId).filter((id): id is string => Boolean(id)) ?? [] : picked.flatMap((id) => {
    const edge = reports.find((report) => report.id === id)?.edgeId;
    return edge ? [edge] : [];
  });

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setMessage(null);
    try {
      await task();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "That action failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Header />
      <main className="planner" id="content">
        <MapView graph={graph} reports={reports} showBarriers showRest fixedEdgeIds={highlight} is3d maxGrade={profile.maxGrade} onSelectReport={(id) => setPicked((current) => current.includes(id) ? current : [...current, id])} />
        <aside className="planner-side">
          <div className="tabs" role="tablist">
            {([
              ["simulate", "Simulate"],
              ["budget", "Budget"],
              ["equity", "Equity"],
              ["ask", "Ask"],
              ["order", "Work order"],
              ["clusters", "Clusters"],
            ] as const).map(([id, label]) => (
              <button key={id} type="button" role="tab" aria-pressed={tab === id} onClick={() => setTab(id)}>{label}</button>
            ))}
          </div>
          <label className="label" htmlFor="planner-profile">Profile</label>
          <select id="planner-profile" className="field" value={profile.name in PROFILES ? profile.name : "wheelchair"} onChange={(event) => {
            const next = PROFILES[event.target.value];
            if (next) setProfile(cloneProfile(next));
          }}>
            {Object.keys(PROFILES).map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
          {message && <p className="callout" role="status">{message}</p>}

          {tab === "simulate" && (
            <section>
              <h2>Simulator</h2>
              <p className="muted">Select barriers on the map or from the list, then calculate the change. Nothing is marked resolved until you say so.</p>
              <ul style={{ listStyle: "none", padding: 0 }}>
                {open.map((report) => (
                  <li key={report.id}>
                    <label className="check">
                      <input type="checkbox" checked={picked.includes(report.id)} onChange={() => setPicked((current) => current.includes(report.id) ? current.filter((id) => id !== report.id) : [...current, report.id])} />
                      {BARRIER_LABELS[report.barrierType]} · {formatPercent(posterior(report.alpha, report.beta))}
                    </label>
                  </li>
                ))}
                {open.length === 0 && <li>No open reports. Numbers stay blank.</li>}
              </ul>
              <button type="button" className="btn btn-primary" disabled={!routing || picked.length === 0 || busy} onClick={() => void run(async () => {
                if (!routing) return;
                setSim(await routing.simulate(picked, "clinic", profile, toInputs(reports)));
              })}>{t("fix")}</button>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0,1fr))", gap: 8, marginTop: 12 }}>
                <div className="stat"><span className="mono">{t("residents")}</span><b>{formatSigned(sim?.delta.pop)}</b></div>
                <div className="stat"><span className="mono">{t("aged")}</span><b>{formatSigned(sim?.delta.pop65)}</b></div>
                <div className="stat"><span className="mono">{t("coverage")}</span><b>{formatPp(sim?.delta.pct)}</b></div>
              </div>
              {sim && (
                <p className="muted">Before {formatCount(sim.before.pop)} residents ({formatPercent(sim.before.pct)}). After {formatCount(sim.after.pop)} ({formatPercent(sim.after.pct)}).</p>
              )}
              <button type="button" className="btn btn-secondary" disabled={picked.length === 0 || busy} onClick={() => void run(async () => {
                await Promise.all(picked.map((id) => updateReportFields(id, { status: "resolved" })));
                setMessage("Marked resolved.");
              })}>Mark selected resolved</button>
            </section>
          )}

          {tab === "budget" && (
            <section>
              <h2>Budget optimiser</h2>
              {!flags.optimiser && <p>The optimiser is switched off in Remote Config.</p>}
              <label className="label" htmlFor="budget">How many fixes can you fund?</label>
              <input id="budget" className="field" type="number" min={1} max={20} value={budget} onChange={(event) => setBudget(Number(event.target.value))} />
              <button type="button" className="btn btn-primary" disabled={!flags.optimiser || !routing || busy} onClick={() => void run(async () => {
                if (!routing) return;
                setPlan(await routing.optimise(budget, "clinic", profile, toInputs(reports)));
                setShowChosen(true);
              })}>Find the fixes</button>
              {plan && (
                <>
                  <p>Objective: {plan.objective === "population" ? "population" : "covered nodes, because population is unknown"}.</p>
                  <p>Total change: residents {formatSigned(plan.delta.pop)}, 65+ {formatSigned(plan.delta.pop65)}, coverage {formatPp(plan.delta.pct)}.</p>
                  <ol>
                    {plan.chosen.map((step) => (
                      <li key={step.reportId}>
                        {reports.find((report) => report.id === step.reportId)?.barrierType ?? step.reportId}: this step {formatSigned(step.popUnlocked)} residents, cumulative {formatSigned(step.cumulativePop)}
                      </li>
                    ))}
                  </ol>
                  <button type="button" className="btn btn-secondary" aria-pressed={showChosen} onClick={() => setShowChosen((value) => !value)}>Show on map</button>
                </>
              )}
            </section>
          )}

          {tab === "equity" && (
            <section>
              <h2>Equity</h2>
              <button type="button" className="btn btn-secondary" disabled={!routing || busy} onClick={() => void run(async () => {
                if (!routing) return;
                setEquity(await routing.equity("clinic", profile, toInputs(reports)));
              })}>Calculate zones</button>
              {equity && !equity.available && <p className="callout">{equity.reason}</p>}
              {equity?.available && (
                <div>
                  <p className="muted">Each point is a 300 m zone. Horizontal is the 65+ share. Vertical is clinic coverage.</p>
                  <div style={{ position: "relative", height: 220, background: "#fff", border: "1px solid var(--border)", borderRadius: 16 }}>
                    {equity.zones.map((zone) => (
                      <span key={zone.id} title={`coverage ${formatPercent(zone.coveragePct)}, 65+ ${formatPercent(zone.pop65Share)}`} style={{
                        position: "absolute",
                        left: `${Math.min(100, Math.max(0, (zone.pop65Share ?? 0) * 100))}%`,
                        bottom: `${Math.min(100, Math.max(0, (zone.coveragePct ?? 0) * 100))}%`,
                        width: 10,
                        height: 10,
                        borderRadius: 99,
                        background: "var(--shortest)",
                        transform: "translate(-50%, 50%)",
                      }} />
                    ))}
                  </div>
                  <p>{equity.zones.length} zones with population. Zones without people are omitted.</p>
                </div>
              )}
            </section>
          )}

          {tab === "ask" && (
            <section>
              <h2>{t("askMap")}</h2>
              {!flags.planner_chat && <p>Ask the map is switched off in Remote Config.</p>}
              <label className="label" htmlFor="ask">Question</label>
              <textarea id="ask" className="field" rows={3} value={question} onChange={(event) => setQuestion(event.target.value)} />
              <button type="button" className="btn btn-primary" disabled={!flags.planner_chat || !prepared || busy} onClick={() => void run(async () => {
                if (!prepared) return;
                const result = await askTheMap(question, (name, args) => executePlannerTool(name, args, {
                  graph: prepared,
                  barriers: toInputs(reports),
                  profile,
                }));
                setAnswer(result);
              })}>Ask</button>
              {answer && (
                <article className="card" style={{ padding: 14 }}>
                  <InferenceBadge source={answer.inferenceSource} />
                  <p>{answer.explanation}</p>
                  <details>
                    <summary>Show the numbers</summary>
                    <pre style={{ whiteSpace: "pre-wrap" }}>{JSON.stringify(answer.calls, null, 2)}</pre>
                  </details>
                </article>
              )}
            </section>
          )}

          {tab === "order" && (
            <section>
              <h2>Work order</h2>
              <p className="muted">Pick one open report in the simulator list first. The letter may only use figures we computed.</p>
              <button type="button" className="btn btn-primary" disabled={picked.length === 0 || !routing || busy} onClick={() => void run(async () => {
                if (!routing) return;
                const report = reports.find((item) => item.id === picked[0]);
                if (!report) return;
                const simulated = await routing.simulate([report.id], "clinic", profile, toInputs(reports));
                const evidence = {
                  barrierType: report.barrierType,
                  severity: report.severity,
                  description: report.description,
                  verificationCount: Math.max(0, report.alpha + report.beta - 3),
                  posterior: posterior(report.alpha, report.beta),
                  residentsUnlocked: simulated.delta.pop,
                  residents65Unlocked: simulated.delta.pop65,
                  coverageChange: simulated.delta.pct,
                  photoShared: report.photoShared,
                };
                const result = await runHybrid("H", [{ text: `${WORK_ORDER_PROMPT}\n${JSON.stringify(evidence)}` }], { systemInstruction: WORK_ORDER_PROMPT });
                setLetter(result.text);
              })}>Draft letter</button>
              {letter && (
                <>
                  <textarea className="field" rows={10} readOnly value={letter} aria-label="Repair request" />
                  <button type="button" className="btn btn-secondary" onClick={() => void navigator.clipboard.writeText(letter)}>Copy</button>
                  <button type="button" className="btn btn-secondary" onClick={() => {
                    const blob = new Blob([letter], { type: "text/plain" });
                    const url = URL.createObjectURL(blob);
                    const link = document.createElement("a");
                    link.href = url;
                    link.download = "accesslens-work-order.txt";
                    link.click();
                    URL.revokeObjectURL(url);
                  }}>Download .txt</button>
                </>
              )}
            </section>
          )}

          {tab === "clusters" && (
            <section>
              <h2>Clusters</h2>
              <p className="muted">Same barrier type within 25 metres. The summary is written by the model. The grouping is not.</p>
              {clusters.map((cluster) => (
                <article key={cluster.id} className="card" style={{ padding: 12, marginBottom: 10 }}>
                  <strong>{BARRIER_LABELS[cluster.primary.barrierType]}</strong>
                  <p>{cluster.members.length} report{cluster.members.length === 1 ? "" : "s"}</p>
                  {cluster.primary.clusterSummary && <p>{cluster.primary.clusterSummary}</p>}
                  <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void run(async () => {
                    const result = await runHybrid("F", [{ text: `${MERGE_PROMPT}\n${JSON.stringify(cluster.members.map((report) => ({ type: report.barrierType, severity: report.severity, description: report.description })))}` }], { systemInstruction: MERGE_PROMPT });
                    await updateReportFields(cluster.primary.id, { clusterSummary: result.text.slice(0, 280) });
                    setMessage("Summary saved on the primary report.");
                  })}>Summarise</button>
                  {cluster.members.length > 1 && (
                    <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void run(async () => {
                      await Promise.all(cluster.members.slice(1).map((report) => updateReportFields(report.id, { status: "merged", mergedInto: cluster.primary.id })));
                      setMessage("Duplicates marked merged.");
                    })}>Merge duplicates</button>
                  )}
                </article>
              ))}
              {clusters.length === 0 && <p>No open reports to cluster.</p>}
            </section>
          )}
        </aside>
      </main>
    </>
  );
}
