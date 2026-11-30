import { useState } from "react";
import { Link } from "react-router-dom";
import { runHybrid, type HybridResult } from "../ai/hybrid";
import { CAPTURE_PROMPTS } from "../ai/prompts";
import { InferenceBadge } from "../components/ui";
import { preparePhoto } from "../lib/photo";
import { isFirebaseConfigured } from "../firebase/init";

export function Smoke() {
  const [note, setNote] = useState("Describe the most significant accessibility barrier in this photo. If you cannot tell, say so.");
  const [photo, setPhoto] = useState<{ base64: string; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<HybridResult<unknown> | null>(null);

  return (
    <main className="wrap" style={{ paddingTop: 32, paddingBottom: 64, maxWidth: 800 }}>
      <p><Link to="/">Back</Link></p>
      <h1>AI smoke test</h1>
      <p>Sends one image and a prompt through <code>runHybrid</code> and shows <code>inferenceSource</code>. This call is a user gesture, which Chrome requires before the on-device model can download.</p>
      {!isFirebaseConfigured() && (
        <p className="callout">Firebase environment variables are missing, so the SDK cannot be initialised. Add them to <code>web/.env.local</code> and restart. Routing and reports saved on this device still work.</p>
      )}
      <label className="label" htmlFor="shot">Photo (JPEG or PNG)</label>
      <input id="shot" className="field" type="file" accept="image/jpeg,image/png" onChange={(event) => {
        const file = event.target.files?.[0];
        if (!file) return;
        void preparePhoto(file).then((prepared) => setPhoto({ base64: prepared.base64, url: prepared.url }));
      }} />
      {photo && <img src={photo.url} alt="Chosen smoke-test photo" style={{ width: "100%", maxHeight: 280, objectFit: "cover", borderRadius: 16, marginTop: 12 }} />}
      <label className="label" htmlFor="prompt" style={{ marginTop: 16 }}>Prompt</label>
      <textarea id="prompt" className="field" rows={5} value={note} onChange={(event) => setNote(event.target.value)} />
      <p className="muted">Capture prompt v1 is also available for judges:</p>
      <pre style={{ whiteSpace: "pre-wrap", background: "var(--surface)", padding: 12, borderRadius: 12 }}>{CAPTURE_PROMPTS.v1}</pre>
      <button
        type="button"
        className="btn btn-primary"
        disabled={busy || !photo}
        onClick={() => {
          if (!photo) return;
          setBusy(true);
          setError(null);
          void runHybrid("smoke", [
            { text: note },
            { inlineData: { mimeType: "image/jpeg", data: photo.base64 } },
          ], { expectsImage: true, systemInstruction: note })
            .then((value) => setResult(value))
            .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "The smoke test failed."))
            .finally(() => setBusy(false));
        }}
      >
        {busy ? "Running…" : "Run hybrid inference"}
      </button>
      <div aria-live="polite" style={{ marginTop: 16 }}>
        {error && <p className="callout">{error}</p>}
        {result && (
          <article className="card" style={{ padding: 16 }}>
            <InferenceBadge source={result.inferenceSource} />
            <p className="mono">{result.latencyMs} ms · feature {result.feature}</p>
            <p>{result.text || "The model returned an empty reply."}</p>
          </article>
        )}
      </div>
    </main>
  );
}
