import { initializeApp, type FirebaseApp, type FirebaseOptions } from "firebase/app";
import { initializeAppCheck, ReCaptchaEnterpriseProvider, type AppCheck } from "firebase/app-check";
import { getAuth, signInAnonymously, type Auth, type User } from "firebase/auth";
import { getAI, GoogleAIBackend, type AI } from "firebase/ai";
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from "firebase/firestore";
import { fetchAndActivate, getRemoteConfig, getValue, type RemoteConfig } from "firebase/remote-config";
import { getStorage, type FirebaseStorage } from "firebase/storage";
import { DEFAULT_FEATURE_FLAGS, type FeatureFlags } from "../contracts";

export interface RemoteSettings {
  inferenceMode: string;
  cloudModel: string;
  capturePromptVersion: string;
  flags: FeatureFlags;
}

const fallbackSettings: RemoteSettings = {
  inferenceMode: "prefer_on_device",
  cloudModel: "",
  capturePromptVersion: "v1",
  flags: DEFAULT_FEATURE_FLAGS,
};

let app: FirebaseApp | null = null;
let ai: AI | null = null;
let auth: Auth | null = null;
let db: Firestore | null = null;
let storage: FirebaseStorage | null = null;
let remoteConfig: RemoteConfig | null = null;
let appCheck: AppCheck | null = null;
let settings: RemoteSettings = fallbackSettings;
let configured = false;

function readOptions(): FirebaseOptions | null {
  const apiKey = import.meta.env.VITE_FIREBASE_API_KEY;
  const authDomain = import.meta.env.VITE_FIREBASE_AUTH_DOMAIN;
  const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID;
  const appId = import.meta.env.VITE_FIREBASE_APP_ID;
  if (!apiKey || !authDomain || !projectId || !appId) return null;
  const options: FirebaseOptions = {
    apiKey,
    authDomain,
    projectId,
    appId,
  };
  if (import.meta.env.VITE_FIREBASE_STORAGE_BUCKET) options.storageBucket = import.meta.env.VITE_FIREBASE_STORAGE_BUCKET;
  if (import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID) {
    options.messagingSenderId = import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID;
  }
  return options;
}

function parseFlags(raw: string): FeatureFlags {
  try {
    const parsed = JSON.parse(raw) as Partial<FeatureFlags>;
    return {
      voice: parsed.voice !== false,
      guidance: parsed.guidance !== false,
      verify: parsed.verify !== false,
      planner_chat: parsed.planner_chat !== false,
      optimiser: parsed.optimiser !== false,
      multilingual: parsed.multilingual !== false,
    };
  } catch {
    return DEFAULT_FEATURE_FLAGS;
  }
}

export function isFirebaseConfigured(): boolean {
  return configured;
}

export function getAi(): AI | null {
  return ai;
}

export function getDb(): Firestore | null {
  return db;
}

export function getFirebaseAuth(): Auth | null {
  return auth;
}

export function getBucket(): FirebaseStorage | null {
  return storage;
}

export function getRemoteSettings(): RemoteSettings {
  return settings;
}

export function initFirebase(): { configured: boolean; appCheckReady: boolean } {
  if (app) return { configured, appCheckReady: appCheck != null };
  const options = readOptions();
  if (!options) return { configured: false, appCheckReady: false };
  app = initializeApp(options);
  configured = true;
  if (import.meta.env.DEV) {
    const token = import.meta.env.VITE_APPCHECK_DEBUG_TOKEN;
    (self as unknown as { FIREBASE_APPCHECK_DEBUG_TOKEN: boolean | string }).FIREBASE_APPCHECK_DEBUG_TOKEN =
      token && token !== "true" ? token : true;
  }
  const siteKey = import.meta.env.VITE_FIREBASE_APPCHECK_SITE_KEY;
  if (siteKey) {
    appCheck = initializeAppCheck(app, {
      provider: new ReCaptchaEnterpriseProvider(siteKey),
      isTokenAutoRefreshEnabled: true,
    });
  }
  auth = getAuth(app);
  try {
    db = initializeFirestore(app, {
      localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
    });
  } catch {
    db = initializeFirestore(app, { localCache: persistentLocalCache() });
  }
  if (options.storageBucket) storage = getStorage(app);
  ai = getAI(app, { backend: new GoogleAIBackend() });
  remoteConfig = getRemoteConfig(app);
  remoteConfig.defaultConfig = {
    inference_mode: fallbackSettings.inferenceMode,
    cloud_model: fallbackSettings.cloudModel,
    capture_prompt_version: fallbackSettings.capturePromptVersion,
    feature_flags: JSON.stringify(fallbackSettings.flags),
  };
  remoteConfig.settings.minimumFetchIntervalMillis = 60_000;
  return { configured: true, appCheckReady: appCheck != null };
}

export async function activateRemoteConfig(): Promise<RemoteSettings> {
  if (!remoteConfig) return settings;
  try {
    await fetchAndActivate(remoteConfig);
    settings = {
      inferenceMode: getValue(remoteConfig, "inference_mode").asString() || fallbackSettings.inferenceMode,
      cloudModel: getValue(remoteConfig, "cloud_model").asString(),
      capturePromptVersion: getValue(remoteConfig, "capture_prompt_version").asString() || "v1",
      flags: parseFlags(getValue(remoteConfig, "feature_flags").asString()),
    };
  } catch {
    settings = fallbackSettings;
  }
  return settings;
}

export async function ensureAnonymousUser(): Promise<User | null> {
  if (!auth) return null;
  if (auth.currentUser) return auth.currentUser;
  const credential = await signInAnonymously(auth);
  return credential.user;
}
