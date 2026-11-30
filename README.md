# AccessLens

A destination is only nearby if everyone can reach it.

AccessLens is an accessibility map. People report kerbs, missing ramps and steep slopes with on-device AI, so the photo does not have to leave the phone. A city planner can remove a barrier in a simulator and see how many more residents can reach a clinic. Routes, coverage and the choice of which fix helps most are computed from OpenStreetMap and, when you supply it, WorldPop. The model extracts structure and explains those results. It does not invent the numbers.

Built for **#BuildHybridAI 2026**. Inference goes through **Firebase AI Logic** hybrid mode: Gemini Nano on desktop Chrome, with an automatic cloud fallback everywhere else.

## Hybrid architecture

```mermaid
flowchart LR
  subgraph device [On the device]
    Photo[Photo or speech]
    Nano[Firebase AI Logic<br/>Gemini Nano]
    Blur[Face blur]
    Profile[Mobility profile<br/>localStorage only]
    Speech[Spoken guidance]
    Router[Dijkstra worker]
  end
  subgraph cloud [Cloud, only when needed]
    Gemini[Gemini cloud model]
    Tools[Function calling]
  end
  subgraph data [Deterministic]
    Graph[OSM walking graph]
    Pop[WorldPop, if provided]
    Store[Firestore reports]
  end
  Photo --> Nano
  Nano -->|BarrierReport JSON| Store
  Nano -->|unavailable| Gemini
  Gemini --> Store
  Profile --> Router
  Graph --> Router
  Store --> Router
  Pop --> Router
  Router --> Speech
  Tools --> Router
  Gemini --> Tools
  Blur -->|opt-in JPEG only| Store
```

What runs where:

| On device | In the cloud | Deterministic TypeScript |
|---|---|---|
| Photo and text to a barrier report | Duplicate-cluster sentence | Edge costs, Dijkstra, rest penalty |
| Mobility profile from the person's words | Ask the map, via function calling | Coverage, fix simulation, greedy budget |
| Spoken phrasing of computed steps | Repair-letter draft | Equity zones |
| UI translation, cached in localStorage | Fallback when Nano is missing | Snapping a point to a graph edge |
| Face blur before an optional upload | | |

## Firebase AI Logic calls

The SDK is `firebase` 12.19 (`firebase/ai`). Every feature below calls `getGenerativeModel` and then `generateContent` or `startChat`.

| Feature | Mode | Call site | SDK |
|---|---|---|---|
| Shared hybrid model | per feature, overridable by Remote Config | `web/src/ai/hybrid.ts` lines 133–154 | `getGenerativeModel` |
| Device model download | after a click | `web/src/ai/hybrid.ts` lines 174 and 201 | `initializeDeviceModel` |
| Generate and read `inferenceSource` | | `web/src/ai/hybrid.ts` line 228 | `generateContent` |
| A Photo to barrier | prefer on-device | `web/src/pages/Citizen.tsx` line 129 | `runHybrid("A")` |
| B Voice or text to barrier | prefer on-device | `web/src/pages/Citizen.tsx` line 171 | `runHybrid("B")` |
| C Profile from words | prefer on-device | `web/src/pages/Citizen.tsx` line 502 | `runHybrid("C")` |
| D Spoken guidance | prefer on-device | `web/src/pages/Citizen.tsx` line 263 | `runHybrid("D")` |
| E Translate UI | prefer on-device | `web/src/i18n.tsx` line 98 | `runHybrid("E")` |
| F Cluster sentence | prefer cloud | `web/src/pages/Planner.tsx` line 268 | `runHybrid("F")` |
| G Ask the map | cloud only, tools | `web/src/ai/cloud.ts` lines 117–128, used from `web/src/pages/Planner.tsx` line 197 | `getGenerativeModel` + `startChat` + `functionDeclarations` |
| H Work order | prefer cloud | `web/src/pages/Planner.tsx` line 237 | `runHybrid("H")` |
| Smoke test | prefer on-device | `web/src/pages/Smoke.tsx` line 43 | `runHybrid("smoke")` |
| Backend | Gemini Developer API | `web/src/firebase/init.ts` line 125 | `getAI` + `GoogleAIBackend` |
| App Check | reCAPTCHA Enterprise, debug token in dev | `web/src/firebase/init.ts` lines 104–114 | `initializeAppCheck` |

Structured output sets both `inCloudParams.generationConfig.responseSchema` and `onDeviceParams.promptOptions.responseConstraint` to the same `Schema`. Invalid JSON is retried once, then the person fills the form by hand.

Add `?debug=1` to any page to see the last 20 calls with feature, source, latency and whether validation passed.

## Run it

```bash
cd web
cp .env.example .env.local
# fill in the Firebase web config and the reCAPTCHA Enterprise site key
npm install
npm run dev
```

Open http://localhost:5173.

| Page | What to try |
|---|---|
| `/` | Live 3D map of the committed Ipoh graph, or the illustrative map if `graph.json` is missing. Simulator figures stay "—" until a real report exists, and stay "—" for population until a WorldPop raster is built in. |
| `/app` | Report a barrier with a photo, voice or text. Review the fields. Submit. Plan a route and compare shortest with accessible. |
| `/planner` | Select a report, press Fix, run the budget optimiser, ask the map, draft a work order. |
| `/smoke` | One image plus a prompt. The badge shows On-device or Cloud. |

Without Firebase env vars the map, router and on-device form still work. Reports stay in this browser and are labelled as such. AI calls explain that Firebase is not configured.

### On-device Gemini Nano

On-device inference needs **desktop Chrome 139 or newer**.

1. Open `chrome://settings/help` and update Chrome.
2. Open `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input` and set it to **Enabled**. Restart Chrome.
3. In the app, click the **On-device model** pill. That click is the user gesture `initializeDeviceModel` needs. The pill shows available, downloading with a percent, or unavailable → cloud fallback.
4. Optional, in DevTools: `await LanguageModel.availability()` should be `available`, `downloading` or `downloadable`. If it is `downloadable`, the pill starts the download.

Phones and other browsers use the cloud fallback. That fallback is part of the demo. The badge on each result is the SDK's `inferenceSource`, not a guess.

### App Check debug token

App Check uses reCAPTCHA Enterprise. In a dev build the app sets `self.FIREBASE_APPCHECK_DEBUG_TOKEN = true` before `initializeAppCheck` (`web/src/firebase/init.ts`).

1. Put the site key in `VITE_FIREBASE_APPCHECK_SITE_KEY`.
2. Run the app, open the console, and copy the printed debug token.
3. Firebase console → Security → App Check → Apps → Manage debug tokens → add it.
4. Enforce App Check for Firebase AI Logic. Do not add localhost to the reCAPTCHA allowlist.
5. To reuse one token, set `VITE_APPCHECK_DEBUG_TOKEN` in `.env.local`. Do not commit it. Production builds do not force the debug token.

Anonymous Auth signs the visitor in on first load. Firestore uses a multi-tab persistent cache, so a report made offline queues and shows **Saved offline · will sync** while `hasPendingWrites` is true.

### Tests

```bash
cd web
npm test
```

Vitest covers the binary heap, edge costs (unknown grade and surface, steps, the Beta posterior), Dijkstra, coverage, the greedy optimiser, and the hidden equity view when 65+ data is absent. Fixtures live in `/tests/fixtures` and are not loaded by the app.

## Data pipeline

Python 3.11 or 3.12.

```bash
cd pipeline
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
python build_graph.py \
  --bbox 101.085,4.593,101.097,4.604 \
  --out ../web/public/data/graph.json
```

`--place "Ipoh, Perak, Malaysia"` works instead of `--bbox`. Add `--worldpop country.tif` and, optionally, `--worldpop65 country_65.tif` and `--dem dem.tif`.

The committed `web/public/data/graph.json` was built from that bbox on 30 Nov 2026 (678 nodes, 950 edges, 26 POIs). It has **no population and no grade**. Those fields are null or absent, and the UI says so. About 90% of edges have no surface tag. Routes through them show "Some of this route has no accessibility data".

If `overpass-api.de` is blocked, set `OVERPASS_URL` to another Overpass root, without `/interpreter`.

### WorldPop, downloaded by hand

1. Go to https://www.worldpop.org/ and open the 100 m unconstrained or constrained population for the country (Malaysia: `mys_ppp_2020.tif` under WorldPop gridded population).
2. The 65+ raster is a separate age-structure download. Skip it if you do not have it. Do not derive 65+ by multiplying total population by a guessed rate.
3. Pass the GeoTIFF paths to `build_graph.py`. The script clips to the graph bounds and snaps each cell to the nearest node. Nodata and non-positive cells are dropped.

## Data sources and licences

| Source | Use | Licence |
|---|---|---|
| OpenStreetMap, via OSMnx | Walking graph, POIs, tags | ODbL. © OpenStreetMap contributors. https://www.openstreetmap.org/copyright |
| OpenFreeMap | Vector tiles, liberty style, 3D buildings | https://openfreemap.org |
| WorldPop | Population and optional 65+ rasters, only if you pass them in | CC BY 4.0. https://www.worldpop.org |

The map footer attributes OpenStreetMap and OpenFreeMap.

## Deploy

Spark plan. No Cloud Functions.

```bash
cd web && npm run build
npx firebase-tools deploy --only hosting,firestore:rules,storage
```

Set the default project in `.firebaserc`. Hosting serves `web/dist` and rewrites routes to `index.html`. Register a production App Check provider before you send the public URL to anyone other than judges using a debug token.

## Limitations

- Surface, lighting, kerb, width and grade are unknown wherever OSM or a DEM did not provide them. Unknown is a penalty and a warning, not a free pass.
- The committed graph has no WorldPop extract, so resident and 65+ counts stay unknown. The equity chart stays hidden for the same reason.
- Chrome's `SpeechRecognition` may send audio to a server. The step that turns the transcript into a report still goes through hybrid inference. This is stated in the app only as behaviour of the browser API; the README is the place that records it.
- On-device multimodal input needs the Chrome flag above, and it does not run on phones.
- Face blur uses MediaPipe. If it fails, the photo is not uploaded.
- Duplicate grouping is deterministic (same type, 25 m). The one-line summary is the only part the model writes.
- H3 aggregation, a native Android/iOS build of the same SDK, new-facility location search, and a wider Ipoh pilot are not in this build.

## Roadmap

- Android and iOS through the same Firebase AI Logic hybrid SDK.
- H3 aggregation of reports (`h3` is reserved and stored as null).
- Where to place a new clinic, using the same coverage function.
- An Ipoh pilot with a WorldPop raster and a local DEM so grade and population stop being unknown.

## Licence

Apache-2.0. See `LICENSE`.
