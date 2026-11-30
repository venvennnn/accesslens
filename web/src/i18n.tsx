import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { runHybrid } from "./ai/hybrid";
import { TRANSLATE_PROMPT } from "./ai/prompts";
import { translationSchema } from "./ai/schemas";
import { parseTranslation } from "./ai/validate";
import { LANGUAGE_LABELS, type LanguageCode } from "./contracts";
import { getRemoteSettings } from "./firebase/init";

export const COPY = {
  reportBarrier: "Report a barrier",
  openPlanner: "Open the planner view",
  how: "How it works",
  privateByDesign: "Private by design",
  forPlanners: "For planners",
  tryDemo: "Try the demo",
  reviewReport: "Review report",
  barrier: "Barrier",
  severity: "Severity",
  affects: "Affects",
  note: "Note",
  needsChecking: "Needs checking",
  photoStays: "Photo stays on this phone",
  sharePhoto: "Also share the photo (faces blurred first)",
  submit: "Submit report",
  savedOffline: "Saved offline · will sync",
  planRoute: "Plan a route",
  startGuidance: "Start guidance",
  describeMove: "Describe how you move",
  shortest: "Shortest",
  accessible: "Accessible · recommended",
  uncertainRoute: "Some of this route has no accessibility data",
  stillThere: "Is it still there?",
  yes: "Yes",
  no: "No",
  askMap: "Ask the map",
  fix: "Fix",
  residents: "Residents",
  aged: "Aged 65+",
  coverage: "Coverage",
} as const;

export type CopyKey = keyof typeof COPY;

const CACHE = "accesslens.i18n";

interface I18nValue {
  language: LanguageCode;
  setLanguage: (language: LanguageCode) => void;
  t: (key: CopyKey) => string;
  translating: boolean;
  error: string | null;
}

const I18nContext = createContext<I18nValue | null>(null);

function readCache(language: LanguageCode): Partial<Record<CopyKey, string>> | null {
  try {
    const raw = localStorage.getItem(`${CACHE}.${language}`);
    return raw ? (JSON.parse(raw) as Partial<Record<CopyKey, string>>) : null;
  } catch {
    return null;
  }
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<LanguageCode>("en");
  const [table, setTable] = useState<Partial<Record<CopyKey, string>>>({});
  const [translating, setTranslating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const stored = localStorage.getItem("accesslens.lang");
    if (stored === "ms" || stored === "ta" || stored === "zh" || stored === "hi" || stored === "en") {
      setLanguageState(stored);
      if (stored !== "en") setTable(readCache(stored) ?? {});
    }
  }, []);

  const setLanguage = (next: LanguageCode) => {
    setLanguageState(next);
    localStorage.setItem("accesslens.lang", next);
    setError(null);
    if (next === "en") {
      setTable({});
      return;
    }
    if (!getRemoteSettings().flags.multilingual) {
      setError("Translation is switched off.");
      return;
    }
    const cached = readCache(next);
    if (cached) {
      setTable(cached);
      return;
    }
    setTranslating(true);
    const keys = Object.keys(COPY) as CopyKey[];
    void runHybrid(
      "E",
      [{ text: `${TRANSLATE_PROMPT}\nLanguage: ${LANGUAGE_LABELS[next]}\n${JSON.stringify(COPY)}` }],
      { schema: translationSchema(keys), systemInstruction: TRANSLATE_PROMPT, validate: (value) => parseTranslation(value, keys) },
    )
      .then((result) => {
        const translated = result.data ?? {};
        localStorage.setItem(`${CACHE}.${next}`, JSON.stringify(translated));
        setTable(translated);
      })
      .catch((reason: unknown) => {
        setError(reason instanceof Error ? reason.message : "Translation failed. The interface stays in English.");
        setTable({});
      })
      .finally(() => setTranslating(false));
  };

  const value = useMemo<I18nValue>(() => ({
    language,
    setLanguage,
    translating,
    error,
    t: (key) => table[key] ?? COPY[key],
  }), [language, table, translating, error]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const value = useContext(I18nContext);
  if (!value) throw new Error("useI18n must be used inside I18nProvider");
  return value;
}
