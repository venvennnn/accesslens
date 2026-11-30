# AccessLens — Shared Contracts

Every module builds against these. Change this file first, then the code.
Source of truth in code: `web/src/contracts.ts`.

Missing values are JSON `null` or the UI string "—" / "unknown". They are never replaced with a plausible number.

## 1. Barrier taxonomy (enum, shared by AI schema, router and dashboard)

| id | label | default severity weight |
|---|---|---|
| `broken_pavement` | Broken / uneven pavement | 0.6 |
| `missing_ramp` | Missing kerb ramp / step | 1.0 (blocks wheelchair) |
| `steep_slope` | Steep slope | 0.7 |
| `obstruction` | Obstructed walkway (vehicle, stall, bin…) | 0.6 |
| `no_crossing` | Unsafe / missing pedestrian crossing | 0.8 |
| `inaccessible_entrance` | Building entrance with steps only | 1.0 |
| `no_seating` | No resting place over a long stretch | 0.3 |
| `no_footpath` | No footpath (walking in road) | 0.8 |
| `flooding_drain` | Open drain / flooding | 0.7 |
| `other` | Other | 0.4 |

Severity: `low | medium | high | blocking`.

Routing multipliers for severity (algorithm parameters, not observations) live in `web/src/routing/costs.ts`: low 0.35, medium 0.7, high 1, blocking 1.6. A profile's `barrierSensitivity` overrides the default weight, not the multiplier.

## 2. Firestore collections

### `reports/{reportId}`

```jsonc
{
  "barrierType": "missing_ramp",
  "severity": "high",
  "description": "Kerb, no ramp at junction",
  "affects": ["wheelchair", "pram"],
  "uncertainFields": ["slope_degrees"],
  "confidenceModel": 0.78,
  "lat": 4.5975, "lng": 101.0901,
  "edgeId": "12_18_0",
  "h3": null,
  "inferenceSource": "ON_DEVICE",
  "inputMode": "photo",
  "photoShared": false,
  "photoPath": null,
  "lang": "en",
  "createdBy": "<anon uid>",
  "createdAt": "<serverTimestamp>",
  "clientCreatedAt": 1764400000000,
  "alpha": 2, "beta": 1,
  "status": "open",
  "mergedInto": null,
  "clusterSummary": null
}
```

`inferenceSource` is `ON_DEVICE`, `IN_CLOUD`, or `null` when the person filled the form because the model failed. The UI badge then says the report was filled in by them. The Firebase SDK reports lowercase `on_device` / `in_cloud`; the app stores the uppercase contract values.

`clusterSummary` is an optional one-line string written by feature F. It is not a measurement.

`confidenceModel` may be `null` when no model ran.

### `reports/{reportId}/verifications/{uid}`

```jsonc
{ "stillThere": true, "createdAt": "<serverTimestamp>" }
```

Posterior P(barrier present) = alpha / (alpha + beta). Prior is Beta(2, 1). The router multiplies the edge penalty by this. One verification document per uid, and each one changes alpha or beta by exactly +1.

### Profiles — never in Firestore

Mobility profiles are stored only in `localStorage` (`accesslens.profile`). See §4.

## 3. Graph file (`web/public/data/graph.json`)

Produced by `pipeline/build_graph.py`.

```jsonc
{
  "meta": {
    "area": "…",
    "source": "OpenStreetMap via osmnx",
    "built": "ISO date",
    "crs": "EPSG:4326",
    "hasPopulation": false,
    "hasPop65": false,
    "hasGrade": false
  },
  "nodes": [[lng, lat]],
  "edges": [
    {
      "id": "u_v_k", "u": 0, "v": 1, "len": 42.3,
      "grade": null,
      "highway": "footway", "surface": null,
      "footway": null, "crossing": null, "steps": false,
      "incline": null, "width": null, "kerb": null,
      "wheelchair": null, "lit": null
    }
  ],
  "pois": [
    { "id": "osm:node/123", "kind": "hospital|clinic|doctors|pharmacy|bench|toilet|bus_stop|park", "name": null, "node": 17 }
  ],
  "population": []
}
```

`grade` is set only from a DEM. `steps` is true when `highway=steps`, false when the highway tag says otherwise, and null when the highway tag is missing. An optional `geometry` array of `[lng, lat]` is included when the OSM way is not a straight segment between the nodes.

An empty `population` array means population is unknown. The UI must not treat that as zero. `pop65` is null on every cell unless a 65+ raster was passed, and the UI hides every 65+ figure and says why.

For planner tool `coverage`, `poiKind: "clinic"` means hospital, clinic and doctors together. Any other kind matches that POI kind exactly.

## 4. Mobility profile

```jsonc
{
  "name": "wheelchair",
  "avoidSteps": true,
  "maxGrade": 0.05,
  "restEveryM": null,
  "surfaceSensitivity": 0.8,
  "barrierSensitivity": { "missing_ramp": 1.0 },
  "speedMps": 0.9
}
```

Feature C may return null for `avoidSteps`, `maxGrade`, `restEveryM`, `surfaceSensitivity` and `speedMps` when the person's words do not determine them. The profile is saved only after the person confirms those values. Presets live in `web/src/routing/profiles.ts`.

## 5. Planner tools

Gemini never computes the numbers. It chooses a tool and explains the object the tool returned. Null fields must be described as unknown.

| function | args | returns |
|---|---|---|
| `coverage` | `{ poiKind, profile, maxCost }` | `{ pop, pop65, pct }` plus the node counts the implementation also returns. `pop`, `pop65` and `pct` are null when population is missing. |
| `topBlockingBarriers` | `{ poiKind, profile, k }` | `[{ reportId, popUnlocked, pop65Unlocked, nodesUnlocked }]` |
| `simulateFixes` | `{ reportIds[], poiKind, profile }` | `{ before, after, delta }` |
| `optimiseBudget` | `{ budgetCount, poiKind, profile }` | `{ chosen[], delta, objective }` |
| `equityBreakdown` | `{ poiKind, profile }` | `{ available, reason, zones }`. `available` is false, with a reason, when `pop65` is null. |

`maxCost` defaults to 800, the cost of 800 m of ideal walking (every multiplier is 1). The model may pass another positive finite value; the tool echoes the value it actually used.

## 6. Remote Config keys

| key | default | purpose |
|---|---|---|
| `inference_mode` | `prefer_on_device` | `prefer_on_device \| only_on_device \| prefer_in_cloud \| only_in_cloud` |
| `cloud_model` | `""` (SDK default `gemini-3.5-flash-lite` is then sent explicitly) | override fallback model |
| `capture_prompt_version` | `v1` | prompt switch |
| `feature_flags` | `{"voice":true,"guidance":true,"verify":true,"planner_chat":true,"optimiser":true,"multilingual":true}` | kill-switch |

While `inference_mode` stays `prefer_on_device`, features use the per-feature mode in the build prompt (F and H prefer cloud, G is cloud-only because it needs function calling). Any other remote value overrides the hybrid features. G is always `ONLY_IN_CLOUD`.
