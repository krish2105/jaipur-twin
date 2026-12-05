/// <reference lib="webworker" />
/**
 * Chunk worker (docs/05 section 4): fetch a JTC1 file, decode the wanted tiles, triangulate roofs,
 * build walls, and post each tile's packed buffers back as transferables as soon as it is ready.
 * Keeps the last few files in memory so a later request for other tiles of the same chunk does not
 * fetch again.
 */

import { decodeBuildings, decodeHeader } from '../jtc1';
import { buildTileMesh, meshTransfer, type TileMesh } from '../mesh';

export type WorkerRequest =
  | { type: 'load'; id: number; url: string; tiles: number[]; keyBase: number }
  | { type: 'cancel'; id: number };

export type WorkerResponse =
  | { type: 'tile'; id: number; t: number; mesh: TileMesh; ms: number }
  | { type: 'done'; id: number; error?: string; cancelled?: boolean };

const CACHE_FILES = 8;
const cache = new Map<string, ArrayBuffer>();
const cancelled = new Set<number>();
const controllers = new Map<number, AbortController>();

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
    for (const t of request.tiles) {
      if (cancelled.has(request.id)) break;
      const entry = directory[t];
      if (!entry || entry.bldBytes === 0) continue;
      const started = performance.now();
      const tile = decodeBuildings(buffer, entry.bldOffset, entry.bldBytes);
      const mesh = buildTileMesh(tile, header.quantumCm, request.keyBase + t);
      const message: WorkerResponse = { type: 'tile', id: request.id, t, mesh, ms: performance.now() - started };
      postMessage(message, { transfer: meshTransfer(mesh) });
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

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  if (request.type === 'load') void load(request);
  else {
    cancelled.add(request.id);
    controllers.get(request.id)?.abort();
  }
};
