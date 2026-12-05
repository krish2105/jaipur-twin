# 02 — Architecture

```mermaid
flowchart LR
  subgraph Sources[Open data]
    O1[Overture Maps<br/>buildings, roads, water, divisions]
    O2[OpenStreetMap extras<br/>city walls, gates, names]
    O3[Copernicus DEM GLO-30]
    O4[Sentinel-2 L2A]
    O5[Open Buildings 2.5D<br/>heights]
    O6[ESA WorldCover]
    O7[Ward boundaries<br/>bus GTFS]
  end
  subgraph Bake[Scene pipeline · offline · Python]
    G[local metric grid] --> H[height ladder]
    H --> C[JTC1 building chunks]
    G --> R[rasters: terrain, masks, AO, imagery]
    G --> L[labels, boundaries, landmarks, far LOD]
    C --> M[manifest.json]
    R --> M
    L --> M
  end
  Sources --> Bake
  M --> CDN[(static host<br/>/scene/hash/ immutable)]
  subgraph Web[Browser]
    E[packages/engine<br/>three.js + workers] --> UI[React shell<br/>Explore · EventFlow · About]
    SNAP[(public/cache<br/>offline snapshot)] --- UI
  end
  CDN --> E
  subgraph API[EventFlow API · FastAPI]
    NET[network.json] --> SIM
    FC[forecast<br/>quantile background + event overlay] --> SIM[simulate<br/>15-min fluid queue on the graph]
    SIM --> BP[breakpoint] 
    SIM --> RK[rank]
    AG[Agent team · LangGraph] --> FC
    AG --> SIM
    AG --> RK
    REC[(demo_cache<br/>recorded answers)] --- AG
  end
  UI <--> API
  EV[eval suites + gate] --> RES[(eval/results)]
```

## Components
| Component | Tech | Responsibility |
|---|---|---|
| Scene pipeline | Python, DuckDB, GeoPandas, rasterio | Turn raw open data into the baked scene. Runs on a laptop, not in production |
| Scene data | Static files | `manifest.json`, building chunks, rasters, labels, landmark models. Content-hashed directory |
| Engine | TypeScript, three.js, web workers | Load the manifest, stream and mesh chunks, render, camera, time of day, overlays. Framework-free |
| Web shell | Vite, React, zustand | Panels, controls, i18n, EventFlow workspace, kiosk. Drives the engine through a typed API |
| Forecast | Python | Background demand quantiles per node + event overlay; what-ifs |
| Simulator | NumPy | 15-minute bins on the network graph; pedestrian, road and metro capacity; nine interventions |
| Agent team | LangGraph (same nodes as a plain loop for fallback) | Propose, test, criticise, rank, explain, verify. Models never produce numbers |
| API | FastAPI, Pydantic v2 | Stateless: each run rebuilds from its request, so any instance can answer |
| Eval | pytest, suites, `eval/gate.py` | scene, perf, forecast, simulator, agents, redteam, safety, orchestration, latency |

## Why the engine is separate from React
A city of several hundred thousand buildings needs a render loop that React never touches. The engine
owns the canvas, the workers and the GPU memory. React owns the DOM panels. They meet at one interface:

```ts
// packages/engine/src/api.ts (shape, not final)
interface Engine {
  mount(canvas: HTMLCanvasElement, manifestUrl: string): Promise<void>;
  setTime(minutesIST: number): void;                 // 0..1439
  setDatePreset(p: 'normal' | 'sankranti' | 'diwali'): void;
  setLayer(id: LayerId, on: boolean): void;          // labels, wards, walledCity, metro, region
  setQuality(t: 'auto' | 'lite' | 'low' | 'medium' | 'high' | 'ultra'): void;
  flyTo(target: LandmarkId | { lat: number; lon: number; eye?: number }): Promise<void>;
  setOverlay(frame: EventFlowFrame | null): void;    // node loads, link pressures, procession head
  on(ev: 'camera' | 'progress' | 'pick' | 'tier', cb: (p: unknown) => void): () => void;
  dispose(): void;
}
```

## Coordinates
- Outside the scene: WGS84 latitude and longitude.
- Inside: metres on a local grid centred on the origin in `config/city.yaml` (transverse Mercator centred
  on the origin, scale 1). Scene axes: **x east, y up, z south**.
- The manifest carries a polynomial for grid → lon/lat so the client needs no projection library.

## API contract (v1, `contract/openapi.json`)
| Endpoint | What |
|---|---|
| `GET /healthz` | ok, contract version, engine mode, demo mode |
| `GET /nodes` | the network: nodes with kind, capacity, lat/lon; links with kind and capacity |
| `GET /events` | the event calendar from `config/events.yaml` |
| `POST /forecast` | 15-minute demand per node with p10/p50/p90; deterministic `run_id` |
| `POST /simulate` | simulation with interventions: summary, per-bin rows, link pressures, `source` |
| `POST /breakpoint` | attendance at which each node crosses the comfort line |
| `POST /agent/run` | the agent team: mission events, plan, rejected plans, checks, stress tests, budget used |
| `GET /agent/roster` | agents, layers, and the orchestration graph generated from the compiled graph |
| `POST /agent/ask` | "ask the twin": routes to one tool, answers with that tool's figures and run id |
| `POST /watch/scan` | duty view: alerts for the next 3 hours on the scenario clock |
| `POST /decisions`, `GET /decisions` | approvals and rejections, append-only |
| `GET /evidence` | newest eval metrics per suite + data provenance |

Every response includes `run_id`, `is_synthetic` and `contract_version`. TypeScript types are generated
from the contract and never edited by hand.

## Offline mode
- **City layer:** always offline-capable. After first load a service worker serves the app shell and
  any scene files already fetched.
- **EventFlow layer:** `DEMO_MODE=offline` replays recorded model answers from `data/demo_cache/llm/` or
  uses code policies; every simulation and check is still recomputed. If the API is unreachable the web
  app falls back to `apps/web/public/cache/` (built by `make snapshot`) and says so on screen.

## Versioning and caching
- Scene: `/scene/<content-hash>/...` immutable; `/scene/current.json` points at the live hash.
- App: Vite hashed assets, immutable. `index.html` and `current.json` are never cached.
- A run id is a hash of (request, config hash, scene hash, code version), so the same request always
  shows the same numbers.
