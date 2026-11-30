import {
  addDoc,
  collection,
  doc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  updateDoc,
  type DocumentData,
  type Unsubscribe,
} from "firebase/firestore";
import { ref, uploadBytes } from "firebase/storage";
import {
  isAffects,
  isBarrierType,
  isSeverity,
  type InferenceSourceLabel,
  type InputMode,
  type LanguageCode,
  type Report,
  type ReportStatus,
} from "../contracts";
import { ensureAnonymousUser, getBucket, getDb, getFirebaseAuth } from "../firebase/init";

const LOCAL_KEY = "accesslens.localReports";

function readLocal(): Report[] {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Report[];
    return Array.isArray(parsed) ? parsed.filter(isReport) : [];
  } catch {
    return [];
  }
}

function writeLocal(reports: Report[]): void {
  localStorage.setItem(LOCAL_KEY, JSON.stringify(reports));
}

function isReport(value: unknown): value is Report {
  if (!value || typeof value !== "object") return false;
  const record = value as Report;
  return typeof record.id === "string" && isBarrierType(record.barrierType) && isSeverity(record.severity);
}

function asStatus(value: unknown): ReportStatus {
  return value === "merged" || value === "resolved" ? value : "open";
}

function asSource(value: unknown): InferenceSourceLabel | null {
  return value === "ON_DEVICE" || value === "IN_CLOUD" ? value : null;
}

function asMode(value: unknown): InputMode {
  return value === "voice" || value === "text" ? value : "photo";
}

function asLang(value: unknown): LanguageCode {
  if (value === "ms" || value === "ta" || value === "zh" || value === "hi") return value;
  return "en";
}

export function reportFromFirestore(id: string, data: DocumentData, pending: boolean): Report | null {
  if (!isBarrierType(data.barrierType) || !isSeverity(data.severity)) return null;
  if (typeof data.lat !== "number" || typeof data.lng !== "number") return null;
  const affects = Array.isArray(data.affects) ? data.affects.filter(isAffects) : [];
  const uncertain = Array.isArray(data.uncertainFields)
    ? data.uncertainFields.filter((item): item is string => typeof item === "string")
    : [];
  return {
    id,
    barrierType: data.barrierType,
    severity: data.severity,
    description: typeof data.description === "string" ? data.description : "",
    affects,
    uncertainFields: uncertain,
    confidenceModel: typeof data.confidenceModel === "number" ? data.confidenceModel : null,
    lat: data.lat,
    lng: data.lng,
    edgeId: typeof data.edgeId === "string" ? data.edgeId : null,
    h3: null,
    inferenceSource: asSource(data.inferenceSource),
    inputMode: asMode(data.inputMode),
    photoShared: data.photoShared === true,
    photoPath: typeof data.photoPath === "string" ? data.photoPath : null,
    lang: asLang(data.lang),
    createdBy: typeof data.createdBy === "string" ? data.createdBy : "",
    createdAt: data.createdAt ?? null,
    clientCreatedAt: typeof data.clientCreatedAt === "number" ? data.clientCreatedAt : Date.now(),
    alpha: typeof data.alpha === "number" ? data.alpha : 2,
    beta: typeof data.beta === "number" ? data.beta : 1,
    status: asStatus(data.status),
    mergedInto: typeof data.mergedInto === "string" ? data.mergedInto : null,
    clusterSummary: typeof data.clusterSummary === "string" ? data.clusterSummary : null,
    pending,
  };
}

export type NewReport = Omit<Report, "id" | "pending" | "createdAt" | "alpha" | "beta" | "status" | "mergedInto" | "h3">;

export function watchReports(onChange: (reports: Report[], source: "firestore" | "device") => void): Unsubscribe {
  const db = getDb();
  if (!db) {
    onChange(readLocal(), "device");
    const listener = () => onChange(readLocal(), "device");
    window.addEventListener("accesslens-reports", listener);
    return () => window.removeEventListener("accesslens-reports", listener);
  }
  return onSnapshot(collection(db, "reports"), { includeMetadataChanges: true }, (snap) => {
    const reports = snap.docs
      .map((item) => reportFromFirestore(item.id, item.data(), item.metadata.hasPendingWrites))
      .filter((item): item is Report => item != null);
    onChange(reports, "firestore");
  });
}

export async function createReport(input: NewReport): Promise<Report> {
  const db = getDb();
  const base: Report = {
    ...input,
    id: "",
    h3: null,
    createdAt: null,
    alpha: 2,
    beta: 1,
    status: "open",
    mergedInto: null,
    pending: true,
  };
  if (!db) {
    base.id = `local-${crypto.randomUUID()}`;
    base.createdBy = "device";
    base.pending = false;
    const next = [base, ...readLocal()];
    writeLocal(next);
    window.dispatchEvent(new Event("accesslens-reports"));
    return base;
  }
  const user = await ensureAnonymousUser();
  const created = await addDoc(collection(db, "reports"), {
    ...input,
    createdBy: user?.uid ?? input.createdBy,
    h3: null,
    alpha: 2,
    beta: 1,
    status: "open",
    mergedInto: null,
    createdAt: serverTimestamp(),
    clientCreatedAt: input.clientCreatedAt,
  });
  return { ...base, id: created.id, createdBy: user?.uid ?? input.createdBy };
}

export async function verifyReport(report: Report, stillThere: boolean): Promise<void> {
  const db = getDb();
  if (!db || report.id.startsWith("local-")) {
    const reports = readLocal();
    const next = reports.map((item) => {
      if (item.id !== report.id) return item;
      return stillThere ? { ...item, alpha: item.alpha + 1 } : { ...item, beta: item.beta + 1 };
    });
    writeLocal(next);
    window.dispatchEvent(new Event("accesslens-reports"));
    return;
  }
  const user = await ensureAnonymousUser();
  if (!user) throw new Error("Sign-in is required to verify a barrier.");
  const reportRef = doc(db, "reports", report.id);
  const verificationRef = doc(db, "reports", report.id, "verifications", user.uid);
  await runTransaction(db, async (tx) => {
    const existing = await tx.get(verificationRef);
    if (existing.exists()) throw new Error("You already answered for this barrier.");
    const current = await tx.get(reportRef);
    if (!current.exists()) throw new Error("This report is no longer available.");
    const data = current.data();
    const alpha = typeof data.alpha === "number" ? data.alpha : 2;
    const beta = typeof data.beta === "number" ? data.beta : 1;
    tx.update(reportRef, stillThere ? { alpha: alpha + 1 } : { beta: beta + 1 });
    tx.set(verificationRef, { stillThere, createdAt: serverTimestamp() });
  });
}

export async function updateReportFields(id: string, fields: Record<string, unknown>): Promise<void> {
  const db = getDb();
  if (!db || id.startsWith("local-")) {
    const next = readLocal().map((item) => (item.id === id ? { ...item, ...fields } : item));
    writeLocal(next as Report[]);
    window.dispatchEvent(new Event("accesslens-reports"));
    return;
  }
  await updateDoc(doc(db, "reports", id), fields);
}

export async function uploadBlurredPhoto(reportId: string, blob: Blob): Promise<string | null> {
  const bucket = getBucket();
  const db = getDb();
  if (!bucket || !db || reportId.startsWith("local-")) return null;
  const path = `photos/${reportId}.jpg`;
  await uploadBytes(ref(bucket, path), blob, { contentType: "image/jpeg" });
  await updateDoc(doc(db, "reports", reportId), { photoShared: true, photoPath: path });
  return path;
}

export function currentUid(): string {
  return getFirebaseAuth()?.currentUser?.uid ?? "device";
}
