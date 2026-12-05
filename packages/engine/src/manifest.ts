/**
 * The scene manifest written by `make scene` (docs/04 section 10) and the local-grid maths.
 *
 * Grid: gx east, gy north, metres. Scene: x = gx, z = -gy, y up. Lon/lat only at the edges.
 */

export type Extent = [x0: number, y0: number, x1: number, y1: number];

export interface QualityTierConfig {
  stream_km: number;
  l0_km: number;
  shadows: boolean | number;
  trees: string;
  traffic: boolean;
  dpr_cap: number;
  buildings_mb: number;
}

export interface ChunkEntry {
  cx: number;
  cy: number;
  bytes: number;
  /** Buildings per tile, 16 entries, tile t = ty * 4 + tx. */
  n: number[];
  /** Road pieces per tile. */
  r: number[];
}

export interface LonLatPolynomial {
  lon: number[];
  lat: number[];
  offset: { lon: number; lat: number };
  scale_m: number;
  terms: [number, number][];
}

export interface Manifest {
  version: number;
  city: string;
  origin: { lat: number; lon: number };
  extent: Extent;
  chunk: number;
  tile: number;
  ncx: number;
  ncy: number;
  chunkExt: string;
  quantum: number;
  zmin: number;
  zstep: number;
  /** 20 m heights in one tile per chunk (h_{i}_{j}.png), and an 80 m raster for first paint. */
  height: { lo: string; lo_res: number; res: number; w: number; h: number; tile: number; nx: number; ny: number };
  masks: { res: number; tile: number; nx: number; ny: number };
  ao: { res: number; tile: number; nx: number; ny: number };
  sat: { res: number; tile: number; nx: number; ny: number; lo: string; lo_res: number };
  region: {
    extent: Extent;
    sat: { file: string; res: number; w: number; h: number };
    height: { file: string; res: number; w: number; h: number };
  };
  chunks: ChunkEntry[];
  far: { file: string; buildings: number; roads: number; tiles: number; tile_m: number };
  stats: {
    total: number;
    curated: number;
    mapped: number;
    satellite: number;
    default: number;
    [key: string]: unknown;
  };
  height_sources: string[];
  building_classes: string[];
  road_classes: string[];
  lonlat: LonLatPolynomial;
  files: { labels: string; boundaries: string; landmarks: string; metro: string; water: string };
  sun_date: string;
  sun: { date: string; lat: number; lon: number; presets: { sunrise_offset_min: number; golden_hour_offset_min: number; night: string } };
  /** Drawing values from config/city.yaml (floor height for facades, the ladder's defaults). */
  buildings?: { floor_height_m: number; default_height_m: { small: number; other: number }; wall_skirt_m: number };
  /** Generated trains: headway and dwell, assumptions from config (docs/05 section 11). */
  metro_service?: { headway_min: { peak: number; off_peak: number }; dwell_s: number | null; is_assumption: boolean };
  /** The About panel's text in English and Hindi, numbers filled in by the bake (config/about.yaml). */
  about: { about: AboutText; real: AboutText[]; generated: AboutText[]; limits: AboutText[] };
  imagery_dates: string[];
  quality_tiers: Record<'lite' | 'low' | 'medium' | 'high' | 'ultra', QualityTierConfig>;
  budgets: Record<string, number | number[]>;
  sources: string[];
  limits: string[];
  generated: string[];
  build: { git_sha: string; built_at: string; overture_release: string; osm_data_as_of?: string | null };
  credits?: { text: string }[];
}

export interface AboutText {
  en: string;
  hi: string;
}

export interface SceneRef {
  /** Base URL of the scene folder, ending in "/". */
  base: string;
  hash: string;
  manifest: Manifest;
}

const REQUIRED: (keyof Manifest)[] = [
  'version', 'extent', 'chunk', 'tile', 'ncx', 'ncy', 'zmin', 'zstep', 'height', 'sat', 'region',
  'chunks', 'far', 'stats', 'lonlat', 'files', 'quality_tiers',
];

/** Throws with the missing field names when `data` is not a usable version-1 manifest. */
export function validateManifest(data: unknown): Manifest {
  if (typeof data !== 'object' || data === null) throw new Error('manifest is not an object');
  const record = data as Record<string, unknown>;
  const missing = REQUIRED.filter((key) => !(key in record));
  if (missing.length) throw new Error(`manifest is missing: ${missing.join(', ')}`);
  if (record.version !== 1) throw new Error(`unsupported manifest version ${String(record.version)}`);
  return data as Manifest;
}

/** Fetch scene/current.json (never cached) and then the manifest it points at. */
export async function loadScene(sceneRoot: string, fetcher: typeof fetch = fetch): Promise<SceneRef> {
  const root = sceneRoot.endsWith('/') ? sceneRoot : `${sceneRoot}/`;
  const current = await fetcher(`${root}current.json`, { cache: 'no-cache' });
  if (!current.ok) throw new Error(`no baked scene at ${root} (run make scene)`);
  const { hash } = (await current.json()) as { hash: string };
  const base = `${root}${hash}/`;
  const response = await fetcher(`${base}manifest.json`);
  if (!response.ok) throw new Error(`manifest for scene ${hash} is missing`);
  return { base, hash, manifest: validateManifest(await response.json()) };
}

// ---- grid <-> lon/lat ----

function basis(poly: LonLatPolynomial, gx: number, gy: number): number[] {
  const u = gx / poly.scale_m;
  const v = gy / poly.scale_m;
  return poly.terms.map(([i, j]) => u ** i * v ** j);
}

/** Grid metres -> lon/lat with the bake's cubic polynomials (error under 0.1 m in DETAIL). */
export function gridToLonLat(poly: LonLatPolynomial, gx: number, gy: number): { lon: number; lat: number } {
  const b = basis(poly, gx, gy);
  let lon = poly.offset.lon;
  let lat = poly.offset.lat;
  for (let k = 0; k < b.length; k++) {
    lon += (poly.lon[k] ?? 0) * (b[k] ?? 0);
    lat += (poly.lat[k] ?? 0) * (b[k] ?? 0);
  }
  return { lon, lat };
}

/** Lon/lat -> grid metres: Newton's method on the same polynomials (exact to millimetres). */
export function lonLatToGrid(poly: LonLatPolynomial, lon: number, lat: number): { gx: number; gy: number } {
  const lat0 = (poly.offset.lat * Math.PI) / 180;
  let gx = (lon - poly.offset.lon) * 111_320 * Math.cos(lat0);
  let gy = (lat - poly.offset.lat) * 110_574;
  const h = 1; // metres, for the finite-difference Jacobian
  for (let iteration = 0; iteration < 6; iteration++) {
    const p = gridToLonLat(poly, gx, gy);
    const fx = p.lon - lon;
    const fy = p.lat - lat;
    if (Math.abs(fx) < 1e-11 && Math.abs(fy) < 1e-11) break;
    const px = gridToLonLat(poly, gx + h, gy);
    const py = gridToLonLat(poly, gx, gy + h);
    const a = (px.lon - p.lon) / h;
    const b = (py.lon - p.lon) / h;
    const c = (px.lat - p.lat) / h;
    const d = (py.lat - p.lat) / h;
    const det = a * d - b * c;
    gx -= (d * fx - b * fy) / det;
    gy -= (-c * fx + a * fy) / det;
  }
  return { gx, gy };
}

// ---- tiles ----

export interface TileKey {
  /** Global tile column (east) and row (north) from the DETAIL south-west corner. */
  tx: number;
  ty: number;
}

export function tilesPerSide(m: Manifest): { nx: number; ny: number; perChunk: number } {
  const perChunk = Math.round(m.chunk / m.tile);
  return { nx: m.ncx * perChunk, ny: m.ncy * perChunk, perChunk };
}

export function tileId(m: Manifest, tx: number, ty: number): number {
  return ty * tilesPerSide(m).nx + tx;
}

/** Chunk file and index inside it for a global tile. */
export function tileInChunk(m: Manifest, tx: number, ty: number): { cx: number; cy: number; t: number } {
  const per = tilesPerSide(m).perChunk;
  return { cx: Math.floor(tx / per), cy: Math.floor(ty / per), t: (ty % per) * per + (tx % per) };
}

/** South-west corner of a tile in scene coordinates (x east, z = -north). */
export function tileOrigin(m: Manifest, tx: number, ty: number): { x: number; z: number } {
  return { x: m.extent[0] + tx * m.tile, z: -(m.extent[1] + ty * m.tile) };
}

/** Building count per global tile id, from the manifest's chunk list. */
export function tileCounts(m: Manifest): Uint32Array {
  const { nx, ny, perChunk } = tilesPerSide(m);
  const counts = new Uint32Array(nx * ny);
  for (const chunk of m.chunks) {
    chunk.n.forEach((count, t) => {
      const tx = chunk.cx * perChunk + (t % perChunk);
      const ty = chunk.cy * perChunk + Math.floor(t / perChunk);
      counts[ty * nx + tx] = count;
    });
  }
  return counts;
}

export function chunkUrl(scene: SceneRef, cx: number, cy: number): string {
  return `${scene.base}c_${cx}_${cy}.${scene.manifest.chunkExt}`;
}
