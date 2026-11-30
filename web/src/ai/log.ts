export interface AiLogEntry {
  id: number;
  at: number;
  feature: string;
  inferenceSource: string | null;
  latencyMs: number;
  ok: boolean;
  detail: string;
}

const entries: AiLogEntry[] = [];
const listeners = new Set<() => void>();
let seq = 0;

export function logAi(entry: Omit<AiLogEntry, "id" | "at">): void {
  entries.unshift({ ...entry, id: ++seq, at: Date.now() });
  if (entries.length > 20) entries.length = 20;
  for (const listener of listeners) listener();
}

export function getAiLogs(): AiLogEntry[] {
  return entries;
}

export function subscribeAiLogs(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
