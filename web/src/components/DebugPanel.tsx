import { useSyncExternalStore } from "react";
import { useSearchParams } from "react-router-dom";
import { getAiLogs, subscribeAiLogs } from "../ai/log";

export function DebugPanel() {
  const [params] = useSearchParams();
  const logs = useSyncExternalStore(subscribeAiLogs, getAiLogs, getAiLogs);
  if (params.get("debug") !== "1") return null;
  return (
    <aside className="debug" aria-label="AI debug log">
      <p className="mono" style={{ marginTop: 0 }}>Last {logs.length} AI calls</p>
      {logs.length === 0 && <p className="muted">No model calls yet.</p>}
      <ol style={{ paddingLeft: 18, margin: 0 }}>
        {logs.map((entry) => (
          <li key={entry.id}>
            <strong>{entry.feature}</strong> · {entry.inferenceSource ?? "unknown source"} · {entry.latencyMs} ms · {entry.ok ? "valid" : "failed"}
            <div className="muted">{entry.detail}</div>
          </li>
        ))}
      </ol>
    </aside>
  );
}
