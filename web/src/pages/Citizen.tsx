import { useMemo, useState } from "react";
import { AFFECTS, AFFECTS_LABELS, BARRIER_LABELS, BARRIER_TYPES, SEVERITIES, posterior, type Affects, type BarrierType, type InferenceSourceLabel, type Report, type Severity } from "../contracts";
import { runHybrid } from "../ai/hybrid";
import { capturePrompt, GUIDANCE_PROMPT, PROFILE_PROMPT, VOICE_PROMPT } from "../ai/prompts";
import { barrierReportSchema, mobilitySchema } from "../ai/schemas";
import { parseBarrierDraft, parseProfileDraft, type ProfileDraft } from "../ai/validate";
import { Header } from "../components/Header";
import { InferenceBadge } from "../components/ui";
import { MapView, type RouteLine } from "../components/MapView";
import { getRemoteSettings } from "../firebase/init";
import { useI18n } from "../i18n";
import { blurFaces } from "../lib/blur";
import { ageLabel, formatMetres, formatPercent, timestampMs } from "../lib/format";
import { preparePhoto } from "../lib/photo";
import { createReport, currentUid, uploadBlurredPhoto, verifyReport } from "../lib/reports";
import { listenOnce, speak, speechSupported, stopSpeaking } from "../lib/speech";
import type { BarrierInput } from "../routing/costs";
import { snapToEdge } from "../routing/geo";
import { PROFILES, PROFILE_ORDER, cloneProfile } from "../routing/profiles";
import { routeSteps } from "../routing/steps";
import { useApp } from "../state";
import type { RouteResult } from "../routing/dijkstra";

type Panel = "home" | "review" | "route" | "barrier" | "profile";

interface Draft {
  barrierType: BarrierType;
  severity: Severity;
  affects: Affects[];
  description: string;
  uncertainFields: string[];
  confidence: number | null;
  inferenceSource: InferenceSourceLabel | null;
  inputMode: "photo" | "voice" | "text";
  lat: number | null;
  lng: number | null;
  edgeId: string | null;
}

const EMPTY: Draft = {
  barrierType: "other",
  severity: "medium",
  affects: [],
  description: "",
  uncertainFields: [],
  confidence: null,
  inferenceSource: null,
  inputMode: "photo",
  lat: null,
  lng: null,
  edgeId: null,
};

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

export function Citizen() {
  const { t, language } = useI18n();
  const { graph, reports, profile, setProfile, routing, flags, reportSource } = useApp();
  const [panel, setPanel] = useState<Panel>("home");
  const [is3d, setIs3d] = useState(true);
  const [layers, setLayers] = useState({ barriers: true, rest: true, slopes: false, uncertain: false });
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [photoBlob, setPhotoBlob] = useState<Blob | null>(null);
  const [sharePhoto, setSharePhoto] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [fromNode, setFromNode] = useState<number | null>(null);
  const [toNode, setToNode] = useState<number | null>(null);
  const [pick, setPick] = useState<"from" | "to" | null>(null);
  const [placing, setPlacing] = useState(false);
  const [pair, setPair] = useState<{ shortest: RouteResult; accessible: RouteResult } | null>(null);
  const [query, setQuery] = useState("");
  const [words, setWords] = useState("");
  const [profileDraft, setProfileDraft] = useState<ProfileDraft | null>(null);
  const selected = reports.find((report) => report.id === selectedId) ?? null;
  const pending = reports.some((report) => report.pending);

  const lines: RouteLine[] = useMemo(() => {
    if (!pair) return [];
    return [
      { id: "shortest", coordinates: pair.shortest.geometry, color: "#2B6CB0", width: 5, dashed: true },
      { id: "accessible", coordinates: pair.accessible.geometry, color: "#E07B00", width: 8, dashed: false },
    ];
  }, [pair]);

  const pois = (graph?.pois ?? []).filter((poi) => {
    const name = poi.name ?? poi.kind;
    return name.toLowerCase().includes(query.trim().toLowerCase());
  }).slice(0, 6);

  async function locate(next: Draft): Promise<Draft> {
    if (!graph) return next;
    const position = await new Promise<GeolocationPosition | null>((resolve) => {
      if (!navigator.geolocation) {
        resolve(null);
        return;
      }
      navigator.geolocation.getCurrentPosition((value) => resolve(value), () => resolve(null), { enableHighAccuracy: true, timeout: 8000 });
    });
    if (!position) return next;
    const snap = snapToEdge(graph, position.coords.longitude, position.coords.latitude);
    if (!snap) return { ...next, lat: position.coords.latitude, lng: position.coords.longitude };
    return { ...next, lat: snap.lat, lng: snap.lng, edgeId: snap.edgeId };
  }

  async function onPhoto(file: File) {
    setBusy(true);
    setMessage(null);
    setSharePhoto(false);
    try {
      const prepared = await preparePhoto(file);
      setPhotoUrl(prepared.url);
      setPhotoBlob(prepared.blob);
      let next: Draft = { ...EMPTY, inputMode: "photo" };
      next = await locate(next);
      try {
        const result = await runHybrid("A", [
          { text: capturePrompt(getRemoteSettings().capturePromptVersion) },
          { inlineData: { mimeType: "image/jpeg", data: prepared.base64 } },
        ], {
          expectsImage: true,
          schema: barrierReportSchema,
          systemInstruction: capturePrompt(getRemoteSettings().capturePromptVersion),
          validate: parseBarrierDraft,
        });
        const data = result.data;
        if (data) {
          next = {
            ...next,
            barrierType: data.barrierType,
            severity: data.severity,
            affects: data.affects,
            description: data.description,
            uncertainFields: data.uncertainFields,
            confidence: data.confidence,
            inferenceSource: result.inferenceSource,
          };
        }
      } catch (error) {
        setMessage(error instanceof Error ? `${error.message} Fill the form yourself.` : "The model did not return a report. Fill the form yourself.");
      }
      setDraft(next);
      setPanel("review");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not read that photo.");
    } finally {
      setBusy(false);
    }
  }

  async function onVoiceOrText(mode: "voice" | "text", transcript: string) {
    setBusy(true);
    setMessage(null);
    setPhotoUrl(null);
    setPhotoBlob(null);
    try {
      let next: Draft = { ...EMPTY, inputMode: mode, description: transcript };
      next = await locate(next);
      const result = await runHybrid("B", [{ text: `${VOICE_PROMPT}\n\n${transcript}` }], {
        schema: barrierReportSchema,
        systemInstruction: VOICE_PROMPT,
        validate: parseBarrierDraft,
      });
      if (result.data) {
        next = {
          ...next,
          barrierType: result.data.barrierType,
          severity: result.data.severity,
          affects: result.data.affects,
          description: result.data.description || transcript,
          uncertainFields: result.data.uncertainFields,
          confidence: result.data.confidence,
          inferenceSource: result.inferenceSource,
        };
      }
      setDraft(next);
      setPanel("review");
    } catch (error) {
      setDraft({ ...EMPTY, inputMode: mode, description: transcript });
      setPanel("review");
      setMessage(error instanceof Error ? `${error.message} Fill the form yourself.` : "Fill the form yourself.");
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (draft.lat == null || draft.lng == null) {
      setMessage("Place the barrier on the map before submitting.");
      setPlacing(true);
      return;
    }
    setBusy(true);
    try {
      const created = await createReport({
        barrierType: draft.barrierType,
        severity: draft.severity,
        description: draft.description.slice(0, 500),
        affects: draft.affects,
        uncertainFields: draft.uncertainFields,
        confidenceModel: draft.confidence,
        lat: draft.lat,
        lng: draft.lng,
        edgeId: draft.edgeId,
        inferenceSource: draft.inferenceSource,
        inputMode: draft.inputMode,
        photoShared: false,
        photoPath: null,
        lang: language,
        createdBy: currentUid(),
        clientCreatedAt: Date.now(),
      });
      if (sharePhoto && photoBlob) {
        try {
          const blurred = await blurFaces(photoBlob);
          const path = await uploadBlurredPhoto(created.id, blurred);
          if (!path) setMessage("Report saved. The photo stayed on this phone because cloud storage is not configured.");
        } catch {
          setMessage("Report saved. The photo was not uploaded because faces could not be blurred.");
        }
      }
      setPanel("home");
      setMessage(reportSource === "firestore" ? "Report saved." : "Saved on this device. Add Firebase config to sync it.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save the report.");
    } finally {
      setBusy(false);
    }
  }

  async function plan(from = fromNode, to = toNode) {
    if (!routing || from == null || to == null) return;
    setBusy(true);
    try {
      const result = await routing.routes(from, to, profile, toInputs(reports));
      setPair(result);
      setPanel("route");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not calculate a route.");
    } finally {
      setBusy(false);
    }
  }

  async function guide() {
    if (!graph || !pair?.accessible.found) return;
    const steps = routeSteps(graph, pair.accessible);
    let spoken = steps.map((step) => step.text);
    if (flags.guidance) {
      try {
        const result = await runHybrid("D", [{ text: `${GUIDANCE_PROMPT}\n${JSON.stringify(steps)}` }], { systemInstruction: GUIDANCE_PROMPT });
        if (result.text.trim()) spoken = result.text.split(/\n+/).map((line) => line.trim()).filter(Boolean);
      } catch {
        setMessage("Spoken phrasing used the computed steps. The model was unavailable.");
      }
    }
    stopSpeaking();
    for (const line of spoken) speak(line, language);
    setMessage(spoken.join(" "));
  }

  return (
    <div className="app-frame" id="content">
      <Header />
      {(panel !== "review" || placing) && <div className="app-map">
        <MapView
          graph={graph}
          routes={lines}
          reports={reports}
          showBarriers={layers.barriers}
          showRest={layers.rest}
          showSlopes={layers.slopes}
          showUncertain={layers.uncertain}
          maxGrade={profile.maxGrade}
          is3d={is3d}
          onToggle3d={setIs3d}
          picking={pick != null || placing}
          onPick={(lng, lat) => {
            if (!graph) return;
            if (placing) {
              const snap = snapToEdge(graph, lng, lat);
              if (!snap) return;
              setDraft((current) => ({ ...current, lat: snap.lat, lng: snap.lng, edgeId: snap.edgeId }));
              setPlacing(false);
              setMessage("Placed on the walking network.");
              return;
            }
            if (!pick) return;
            const snap = snapToEdge(graph, lng, lat);
            const node = snap?.node ?? null;
            if (pick === "from") setFromNode(node);
            else setToNode(node);
            setPick(null);
            const nextFrom = pick === "from" ? node : fromNode;
            const nextTo = pick === "to" ? node : toNode;
            if (nextFrom != null && nextTo != null) void plan(nextFrom, nextTo);
          }}
          onSelectReport={(id) => {
            setSelectedId(id);
            setPanel("barrier");
          }}
          overlay={
            <div style={{ position: "absolute", top: 12, left: 12, right: 64, display: "flex", gap: 8, flexWrap: "wrap", zIndex: 2 }}>
              <label className="search" style={{ display: "flex", alignItems: "center", gap: 8, background: "#fff", border: "1px solid var(--border)", borderRadius: 999, padding: "6px 12px", minHeight: 44 }}>
                <span className="live">Search places</span>
                <input aria-label="Search places" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search places" style={{ border: 0, minWidth: 120, outline: "none" }} />
              </label>
              <div className="chips" role="group" aria-label="Map layers">
                {(["barriers", "rest", "slopes", "uncertain"] as const).map((layer) => (
                  <button key={layer} type="button" data-layer={layer} aria-pressed={layers[layer]} onClick={() => setLayers((current) => ({ ...current, [layer]: !current[layer] }))}>
                    {layer === "barriers" ? "Barriers" : layer === "rest" ? "Rest points" : layer === "slopes" ? "Slopes" : "Uncertain"}
                  </button>
                ))}
              </div>
            </div>
          }
        />
      </div>}
      <div aria-live="polite" className="live">{message}</div>
      {placing && (
        <section className="sheet">
          <p style={{ marginTop: 0 }}>Tap the map where the barrier is. It snaps to the nearest walking edge.</p>
          <button type="button" className="btn btn-secondary" onClick={() => setPlacing(false)}>Back to the report</button>
        </section>
      )}
      {panel === "home" && (
        <section className="sheet">
          {message && <p className="callout">{message}</p>}
          {pending && <p className="pill badge-plain">{t("savedOffline")}</p>}
          {query && (
            <ul>
              {pois.map((poi) => (
                <li key={poi.id}>
                  <button type="button" className="btn btn-secondary" onClick={() => { setToNode(poi.node); setPanel("route"); }}>{poi.name ?? poi.kind}</button>
                </li>
              ))}
              {pois.length === 0 && <li className="muted">No matching place in the loaded graph.</li>}
            </ul>
          )}
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <label className="btn btn-primary">
              {busy ? "Reading…" : t("reportBarrier")}
              <input type="file" accept="image/*" capture="environment" hidden onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void onPhoto(file);
              }} />
            </label>
            {flags.voice && (
              <button type="button" className="btn btn-secondary" disabled={!speechSupported() || busy} onClick={() => {
                void listenOnce(language).then((transcript) => onVoiceOrText("voice", transcript)).catch((error: unknown) => {
                  setMessage(error instanceof Error ? error.message : "Voice input failed.");
                });
              }}>Voice</button>
            )}
            <button type="button" className="btn btn-secondary" onClick={() => setPanel("route")}>{t("planRoute")}</button>
          </div>
          <form style={{ marginTop: 12 }} onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const text = String(data.get("text") ?? "").trim();
            if (text) void onVoiceOrText("text", text);
          }}>
            <label className="label" htmlFor="text-report">Or describe it</label>
            <div style={{ display: "flex", gap: 8 }}>
              <input id="text-report" name="text" className="field" placeholder="Missing kerb at the clinic junction" />
              <button className="btn btn-secondary" type="submit">Use text</button>
            </div>
          </form>
        </section>
      )}
      {panel === "review" && !placing && (
        <section className="review">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <button type="button" className="btn-icon" aria-label="Back" onClick={() => setPanel("home")}>←</button>
            <strong style={{ fontFamily: "var(--font-display)" }}>{t("reviewReport")}</strong>
            <InferenceBadge source={draft.inferenceSource} />
          </div>
          <div className="photo-frame" style={{ marginTop: 12 }}>
            {photoUrl ? <img src={photoUrl} alt="The barrier you photographed" /> : <div style={{ padding: 20 }} className="muted">No photo. This report came from words.</div>}
            <span className="pill badge-plain" style={{ position: "absolute", left: 12, bottom: 12 }}>{t("photoStays")}</span>
          </div>
          <label className="label" htmlFor="type" style={{ marginTop: 16 }}>{t("barrier")}</label>
          <select id="type" className="field" value={draft.barrierType} onChange={(event) => setDraft({ ...draft, barrierType: event.target.value as BarrierType })}>
            {BARRIER_TYPES.map((type) => <option key={type} value={type}>{BARRIER_LABELS[type]}</option>)}
          </select>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 12 }}>
            <div>
              <label className="label" htmlFor="severity">{t("severity")}</label>
              <select id="severity" className="field" value={draft.severity} onChange={(event) => setDraft({ ...draft, severity: event.target.value as Severity })}>
                {SEVERITIES.map((level) => <option key={level} value={level}>{level}</option>)}
              </select>
            </div>
            <div>
              <p className="label">{t("affects")}</p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {AFFECTS.map((group) => {
                  const on = draft.affects.includes(group);
                  return (
                    <button key={group} type="button" className="btn btn-secondary" aria-pressed={on} style={{ minHeight: 36, padding: "6px 10px", background: on ? "var(--accessible-tint)" : "#fff" }} onClick={() => {
                      setDraft({ ...draft, affects: on ? draft.affects.filter((item) => item !== group) : [...draft.affects, group] });
                    }}>{AFFECTS_LABELS[group]}</button>
                  );
                })}
              </div>
            </div>
          </div>
          {draft.uncertainFields.length > 0 && (
            <p className="callout"><strong>{t("needsChecking")}:</strong> {draft.uncertainFields.join(", ")}. The model could not determine these from the input.</p>
          )}
          <button type="button" className="btn btn-secondary" onClick={() => setPlacing(true)}>
            {draft.lat == null ? "Place on the map" : "Move it on the map"}
          </button>
          {draft.lat != null && <p className="muted">Snapped to the walking network.</p>}
          <label className="label" htmlFor="note">{t("note")}</label>
          <input id="note" className="field" value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} />
          <label className="check">
            <input type="checkbox" checked={sharePhoto} onChange={(event) => setSharePhoto(event.target.checked)} />
            {t("sharePhoto")}
          </label>
          <button type="button" className="btn btn-primary" style={{ width: "100%" }} disabled={busy} onClick={() => void submit()}>{t("submit")}</button>
          {message && <p className="muted" style={{ textAlign: "center" }}>{message}</p>}
          {pending && <p className="mono" style={{ textAlign: "center", color: "var(--muted)" }}>{t("savedOffline")}</p>}
        </section>
      )}
      {panel === "barrier" && selected && (
        <section className="sheet">
          <button type="button" className="btn-icon" aria-label="Close" onClick={() => setPanel("home")}>×</button>
          <h2 style={{ fontSize: 28 }}>{BARRIER_LABELS[selected.barrierType]}</h2>
          <p>{selected.description || "No description."}</p>
          <p className="muted">{ageLabel(timestampMs(selected.createdAt, selected.clientCreatedAt))} · posterior {formatPercent(posterior(selected.alpha, selected.beta))} · status {selected.status}</p>
          <div style={{ height: 10, background: "var(--surface)", borderRadius: 99 }} aria-hidden="true">
            <div style={{ width: `${Math.round((posterior(selected.alpha, selected.beta) ?? 0) * 100)}%`, height: "100%", background: "var(--barrier)", borderRadius: 99 }} />
          </div>
          <p className="label">Confidence that it is still there</p>
          {flags.verify && selected.status === "open" && (
            <div style={{ display: "flex", gap: 8 }}>
              <button type="button" className="btn btn-primary" onClick={() => void verifyReport(selected, true).then(() => setMessage("Marked still there.")).catch((error: unknown) => setMessage(error instanceof Error ? error.message : "Could not verify."))}>{t("yes")}</button>
              <button type="button" className="btn btn-secondary" onClick={() => void verifyReport(selected, false).then(() => setMessage("Marked not there.")).catch((error: unknown) => setMessage(error instanceof Error ? error.message : "Could not verify."))}>{t("no")}</button>
            </div>
          )}
          <InferenceBadge source={selected.inferenceSource} />
          {message && <p>{message}</p>}
        </section>
      )}
      {panel === "route" && (
        <section className="sheet">
          <div style={{ display: "flex", justifyContent: "space-between" }}>
            <h2 style={{ margin: 0, fontSize: 24 }}>{t("planRoute")}</h2>
            <button type="button" className="btn-icon" aria-label="Close" onClick={() => setPanel("home")}>×</button>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-secondary" aria-pressed={pick === "from"} onClick={() => setPick("from")}>From {fromNode ?? "—"}</button>
            <button type="button" className="btn btn-secondary" aria-pressed={pick === "to"} onClick={() => setPick("to")}>To {toNode ?? "—"}</button>
          </div>
          <label className="label" htmlFor="profile">Profile</label>
          <select id="profile" className="field" value={PROFILE_ORDER.includes(profile.name as typeof PROFILE_ORDER[number]) ? profile.name : "custom"} onChange={(event) => {
            const next = PROFILES[event.target.value];
            if (next) setProfile(cloneProfile(next));
          }}>
            {PROFILE_ORDER.map((name) => <option key={name} value={name}>{name.replace("_", " ")}</option>)}
          </select>
          <button type="button" className="btn btn-secondary" onClick={() => setPanel("profile")}>{t("describeMove")}</button>
          <p className="muted">Your profile stays on this phone. It is not written to Firestore.</p>
          {pair && (
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <article className="stat">
                <span className="mono" style={{ color: "var(--shortest)" }}>{t("shortest")}</span>
                <b>{formatMetres(pair.shortest.distanceM)}</b>
                <span className="muted">{pair.shortest.barriersOnRoute.length} barriers</span>
              </article>
              <article className="stat" style={{ borderColor: "var(--accessible)" }}>
                <span className="mono" style={{ color: "var(--accessible-text)" }}>{t("accessible")}</span>
                <b>{formatMetres(pair.accessible.distanceM)}</b>
                <span className="muted">{pair.accessible.restPoints.length} benches</span>
              </article>
            </div>
          )}
          {pair && (pair.accessible.uncertainEdgesPct > 0 || pair.shortest.uncertainEdgesPct > 0) && <p className="callout">{t("uncertainRoute")}</p>}
          {flags.guidance && <button type="button" className="btn btn-primary" disabled={!pair?.accessible.found} onClick={() => void guide()}>{t("startGuidance")}</button>}
          {message && <p>{message}</p>}
        </section>
      )}
      {panel === "profile" && (
        <section className="sheet">
          <h2 style={{ fontSize: 24 }}>{t("describeMove")}</h2>
          <p className="muted">This stays on your device. Empty fields stay unknown until you set them.</p>
          <textarea className="field" rows={3} value={words} onChange={(event) => setWords(event.target.value)} placeholder="I use a walker and need to rest every 200 m" />
          <button type="button" className="btn btn-secondary" disabled={busy || !words.trim()} onClick={() => {
            setBusy(true);
            void runHybrid("C", [{ text: `${PROFILE_PROMPT}\n\n${words}` }], {
              schema: mobilitySchema,
              systemInstruction: PROFILE_PROMPT,
              validate: parseProfileDraft,
            }).then((result) => setProfileDraft(result.data)).catch((error: unknown) => {
              setMessage(error instanceof Error ? error.message : "Could not read that description.");
            }).finally(() => setBusy(false));
          }}>Read on this device</button>
          {profileDraft && (
            <form onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              const maxGrade = Number(data.get("maxGrade"));
              const restRaw = String(data.get("rest") ?? "");
              const surface = Number(data.get("surface"));
              const speed = Number(data.get("speed"));
              if (!Number.isFinite(maxGrade) || !Number.isFinite(surface) || !Number.isFinite(speed)) return;
              setProfile({
                name: profileDraft.name,
                avoidSteps: data.get("steps") === "on",
                maxGrade,
                restEveryM: restRaw.trim() === "" ? null : Number(restRaw),
                surfaceSensitivity: surface,
                barrierSensitivity: {},
                speedMps: speed,
              });
              setPanel("route");
            }}>
              <p>Suggested name: {profileDraft.name}. Confirm every value before saving.</p>
              <label className="check"><input type="checkbox" name="steps" defaultChecked={profileDraft.avoidSteps === true} /> Avoid steps</label>
              <label className="label" htmlFor="grade">Max grade (blank in the suggestion means unknown)</label>
              <input id="grade" name="maxGrade" className="field" required defaultValue={profileDraft.maxGrade ?? ""} placeholder="unknown" />
              <label className="label" htmlFor="rest">Rest every metres</label>
              <input id="rest" name="rest" className="field" defaultValue={profileDraft.restEveryM ?? ""} placeholder="unknown" />
              <label className="label" htmlFor="surface">Surface sensitivity 0–1</label>
              <input id="surface" name="surface" className="field" required defaultValue={profileDraft.surfaceSensitivity ?? ""} placeholder="unknown" />
              <label className="label" htmlFor="speed">Speed m/s</label>
              <input id="speed" name="speed" className="field" required defaultValue={profileDraft.speedMps ?? ""} placeholder="unknown" />
              <button className="btn btn-primary" type="submit">Save on this phone</button>
            </form>
          )}
          <button type="button" className="btn btn-secondary" onClick={() => setPanel("route")}>Back</button>
        </section>
      )}
    </div>
  );
}
