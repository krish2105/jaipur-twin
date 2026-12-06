/// <reference lib="webworker" />
/**
 * Chunk worker (docs/05 section 4): fetch a JTC1 file, decode the wanted tiles, triangulate roofs,
 * build walls and road ribbons, and post each tile's packed buffers back as transferables as soon
 * as it is ready. Keeps the last few files in memory so a later request for other tiles of the
 * same chunk does not fetch again. Buildings under a hero landmark are dropped or restyled here
 * (footprints.ts), so the main thread never walks a footprint.
 */

import { FootprintIndex, landmarkPass, treeCandidates, type LandmarkHit, type LandmarkOutline } from '../footprints';
import { decodeBuildings, decodeHeader, decodeRoads, type TileBuildings } from '../jtc1';
import { buildTileMesh, meshTransfer, type TileMesh } from '../mesh';
import { buildRoadMeshes, ribbonTransfer, streetLines, trafficInstances, type RoadMeshes } from '../roads';
import { parkedSlots, peopleSlots, type SlotContext } from '../slots';

export type WorkerRequest =
  | {
      type: 'load';
      id: number;
      url: string;
      tiles: number[];
      keyBase: number;
      /** Scene x, z of each requested tile's south-west corner (same order as `tiles`). */
      origins?: [number, number][];
      roads?: boolean;
      skipOptionalRoads?: boolean;
      /** Generated vehicles and people for these tiles (docs/16 sections 4 and 5); tile size in metres. */
      life?: { tileM: number; vehicles: boolean; people: boolean };
    }
  | { type: 'cancel'; id: number }
  | { type: 'context'; context: SlotContext; walk: [number, number] }
  | { type: 'streets'; id: number; url: string; t: number }
  | { type: 'landmarks'; outlines: LandmarkOutline[] }
  | { type: 'trees'; id: number; url: string; t: number; seed: number; tileM: number };

export type WorkerResponse =
  | {
      type: 'tile'; id: number; t: number; mesh: TileMesh; roads: RoadMeshes; traffic: Float32Array | null; people: Float32Array | null;
      landmarks: LandmarkHit[]; ms: number;
    }
  | { type: 'trees'; id: number; t: number; points: Float32Array }
  | { type: 'streets'; id: number; lines: Float32Array; counts: Uint16Array; classes: Uint8Array }
  | { type: 'done'; id: number; error?: string; cancelled?: boolean };

const CACHE_FILES = 8;
const cache = new Map<string, ArrayBuffer>();
const cancelled = new Set<number>();
const controllers = new Map<number, AbortController>();
let outlines: LandmarkOutline[] = [];
let context: SlotContext = { bazaars: [], stations: [] };
let walk: [number, number] = [1, 1.4];

function concat(a: Float32Array | null, b: Float32Array | null): Float32Array | null {
  if (!a?.length) return b?.length ? b : null;
  if (!b?.length) return a;
  const out = new Float32Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}
const EMPTY: TileBuildings = {
  n: 0, heightDm: new Uint16Array(0), baseDm: new Uint16Array(0), flags: new Uint8Array(0), roof: new Uint16Array(0),
  ringCount: new Uint16Array(0), ringLength: new Uint16Array(0), coords: new Int32Array(0),
};

async function fetchChunk(url: string, signal: AbortSignal): Promise<ArrayBuffer> {
  const hit = cache.get(url);
  if (hit) {
    cache.delete(url);
    cache.set(url, hit); // most recently used last
    return hit;
  }
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  const buffer = await response.arrayBuffer();
  cache.set(url, buffer);
  while (cache.size > CACHE_FILES) cache.delete(cache.keys().next().value as string);
  return buffer;
}

async function load(request: Extract<WorkerRequest, { type: 'load' }>): Promise<void> {
  const controller = new AbortController();
  controllers.set(request.id, controller);
  try {
    const buffer = await fetchChunk(request.url, controller.signal);
    const { header, directory } = decodeHeader(buffer);
    const unit = header.quantumCm / 100;
    for (const [k, t] of request.tiles.entries()) {
      if (cancelled.has(request.id)) break;
      const entry = directory[t];
      if (!entry || (entry.bldBytes === 0 && entry.roadBytes === 0)) continue;
      const started = performance.now();
      const tile = entry.bldBytes > 0 ? decodeBuildings(buffer, entry.bldOffset, entry.bldBytes) : EMPTY;
      const origin = request.origins?.[k];
      const pass = origin ? landmarkPass(tile, origin[0], origin[1], unit, outlines) : null;
      const mesh = buildTileMesh(tile, header.quantumCm, request.keyBase + t, undefined, pass ?? {});
      const decoded = request.roads && entry.roadBytes > 0 ? decodeRoads(buffer, entry.roadOffset, entry.roadBytes) : null;
      const roads: RoadMeshes = decoded
        ? buildRoadMeshes(decoded, header.quantumCm, request.skipOptionalRoads)
        : { roads: null, bridges: null };
      const life = request.life;
      const seed = request.keyBase + t;
      let traffic = decoded && life?.vehicles !== false ? trafficInstances(decoded, header.quantumCm) : null;
      let people: Float32Array | null = null;
      if (decoded && origin && life) {
        if (life.vehicles) traffic = concat(traffic, parkedSlots(decoded, unit, origin[0], origin[1], context, seed));
        if (life.people) people = peopleSlots(decoded, unit, origin[0], origin[1], context, new FootprintIndex(tile, unit, life.tileM), walk, seed);
      }
      const message: WorkerResponse = {
        type: 'tile', id: request.id, t, mesh, roads, traffic, people, landmarks: pass?.hits ?? [], ms: performance.now() - started,
      };
      const transfer = [...meshTransfer(mesh), ...ribbonTransfer(roads.roads), ...ribbonTransfer(roads.bridges), ...ribbonTransfer(roads.structures)];
      if (roads.pieces) transfer.push(roads.pieces.buffer as ArrayBuffer, roads.lengths!.buffer as ArrayBuffer);
      if (traffic) transfer.push(traffic.buffer as ArrayBuffer);
      if (people) transfer.push(people.buffer as ArrayBuffer);
      postMessage(message, { transfer });
    }
    postMessage({ type: 'done', id: request.id, cancelled: cancelled.has(request.id) } satisfies WorkerResponse);
  } catch (error) {
    const aborted = error instanceof DOMException && error.name === 'AbortError';
    postMessage({
      type: 'done', id: request.id, cancelled: aborted, error: aborted ? undefined : String(error),
    } satisfies WorkerResponse);
  } finally {
    controllers.delete(request.id);
    cancelled.delete(request.id);
  }
}

async function trees(request: Extract<WorkerRequest, { type: 'trees' }>): Promise<void> {
  let points: Float32Array = new Float32Array(0);
  try {
    const buffer = await fetchChunk(request.url, new AbortController().signal);
    const { header, directory } = decodeHeader(buffer);
    const entry = directory[request.t];
    const tile = entry && entry.bldBytes > 0 ? decodeBuildings(buffer, entry.bldOffset, entry.bldBytes) : EMPTY;
    points = treeCandidates(tile, header.quantumCm / 100, request.tileM, request.seed);
  } catch {
    // No trees for a tile that cannot be read; the ground imagery still shows its green.
  }
  postMessage({ type: 'trees', id: request.id, t: request.t, points } satisfies WorkerResponse, { transfer: [points.buffer as ArrayBuffer] });
}

/** A tile's street centrelines for the look-around road graph (look.ts). */
async function streets(request: Extract<WorkerRequest, { type: 'streets' }>): Promise<void> {
  let result: { lines: Float32Array; counts: Uint16Array; classes: Uint8Array } = { lines: new Float32Array(0), counts: new Uint16Array(0), classes: new Uint8Array(0) };
  try {
    const buffer = await fetchChunk(request.url, new AbortController().signal);
    const { header, directory } = decodeHeader(buffer);
    const entry = directory[request.t];
    if (entry && entry.roadBytes > 0) result = streetLines(decodeRoads(buffer, entry.roadOffset, entry.roadBytes), header.quantumCm);
  } catch {
    // No streets: look-around stays where it is.
  }
  postMessage({ type: 'streets', id: request.id, ...result } satisfies WorkerResponse, {
    transfer: [result.lines.buffer as ArrayBuffer, result.counts.buffer as ArrayBuffer, result.classes.buffer as ArrayBuffer],
  });
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  if (request.type === 'load') void load(request);
  else if (request.type === 'trees') void trees(request);
  else if (request.type === 'streets') void streets(request);
  else if (request.type === 'landmarks') outlines = request.outlines;
  else if (request.type === 'context') {
    context = request.context;
    walk = request.walk;
  }
  else {
    cancelled.add(request.id);
    controllers.get(request.id)?.abort();
  }
};
