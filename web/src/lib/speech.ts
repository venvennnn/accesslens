import type { LanguageCode } from "../contracts";

const SPEECH_LANG: Record<LanguageCode, string> = {
  en: "en-US",
  ms: "ms-MY",
  ta: "ta-IN",
  zh: "zh-CN",
  hi: "hi-IN",
};

interface SpeechResultEvent {
  results: ArrayLike<ArrayLike<{ transcript: string }>>;
}

interface Recognition {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechResultEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function recognitionCtor(): (new () => Recognition) | null {
  const scope = window as unknown as {
    SpeechRecognition?: new () => Recognition;
    webkitSpeechRecognition?: new () => Recognition;
  };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

export function speechSupported(): boolean {
  return recognitionCtor() != null;
}

export function listenOnce(language: LanguageCode): Promise<string> {
  const Ctor = recognitionCtor();
  if (!Ctor) return Promise.reject(new Error("This browser has no speech recognition."));
  const recognition = new Ctor();
  recognition.lang = SPEECH_LANG[language];
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;
  return new Promise((resolve, reject) => {
    recognition.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript?.trim() ?? "";
      if (!transcript) reject(new Error("No speech was heard."));
      else resolve(transcript);
    };
    recognition.onerror = (event) => reject(new Error(event.error || "Speech recognition failed."));
    recognition.onend = () => undefined;
    recognition.start();
  });
}

export function speak(text: string, language: LanguageCode): void {
  if (!("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = SPEECH_LANG[language];
  window.speechSynthesis.speak(utterance);
}

export function stopSpeaking(): void {
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
}
