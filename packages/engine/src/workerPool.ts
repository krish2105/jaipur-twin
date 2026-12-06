/**
 * A small pool of chunk workers: min(4, cores - 1), at least 1 (docs/05 section 4). A chunk file
 * always goes to the same worker, so that worker's file cache serves repeat requests.
 */

import type { LandmarkHit, LandmarkOutline } from './footprints';
import type { TileMesh } from './mesh';
import type { RoadMeshes } from './roads';
import type { SlotContext } from './slots';
import type { WorkerRequest, WorkerResponse } from './workers/chunk.worker';

export interface LoadOptions {
  origins?: [number, number][];
  roads?: boolean;
  skipOptionalRoads?: boolean;
  life?: { tileM: number; vehicles: boolean; people: boolean };
}

export interface StreetLines {
  lines: Float32Array;
  counts: Uint16Array;
  classes: Uint8Array;
}

export interface LoadHandlers {
  onTile: (t: number, mesh: TileMesh, roads: RoadMeshes, traffic: Float32Array | null, people: Float32Array | null, landmarks: LandmarkHit[], ms: number) => void;
  onDone: (result: { error?: string; cancelled?: boolean }) => void;
}

export function poolSize(cores: number): number {
  return Math.max(1, Math.min(4, cores - 1));
}

export class WorkerPool {
  private readonly workers: Worker[] = [];
  private readonly handlers = new Map<number, LoadHandlers>();
  private readonly owner = new Map<number, Worker>();
  private nextId = 1;

  constructor(size: number) {
    for (let i = 0; i < size; i++) {
      const worker = new Worker(new URL('./workers/chunk.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (event: MessageEvent<WorkerResponse>) => this.receive(event.data);
      this.workers.push(worker);
    }
  }

  get size(): number {
    return this.workers.length;
  }

  private readonly treeHandlers = new Map<number, (points: Float32Array) => void>();

  private receive(message: WorkerResponse): void {
    if (message.type === 'trees') {
      this.treeHandlers.get(message.id)?.(message.points);
      this.treeHandlers.delete(message.id);
      return;
    }
    if (message.type === 'streets') {
      this.streetHandlers.get(message.id)?.(message);
      this.streetHandlers.delete(message.id);
      return;
    }
    const handler = this.handlers.get(message.id);
    if (!handler) return;
    if (message.type === 'tile') handler.onTile(message.t, message.mesh, message.roads, message.traffic, message.people, message.landmarks, message.ms);
    else {
      this.handlers.delete(message.id);
      this.owner.delete(message.id);
      handler.onDone(message);
    }
  }

  /** Load tiles of one file; `key` picks the worker (same file, same worker). Returns an id. */
  load(url: string, tiles: number[], key: number, keyBase: number, handlers: LoadHandlers, options: LoadOptions = {}): number {
    const id = this.nextId++;
    const worker = this.workers[Math.abs(key) % this.workers.length]!;
    this.handlers.set(id, handlers);
    this.owner.set(id, worker);
    worker.postMessage({ type: 'load', id, url, tiles, keyBase, ...options } satisfies WorkerRequest);
    return id;
  }

  /** Tree candidates for tile `t` of a chunk file (footprints.ts), from the worker that has it. */
  trees(url: string, key: number, t: number, seed: number, tileM: number, done: (points: Float32Array) => void): void {
    const id = this.nextId++;
    this.treeHandlers.set(id, done);
    this.workers[Math.abs(key) % this.workers.length]!.postMessage({ type: 'trees', id, url, t, seed, tileM } satisfies WorkerRequest);
  }

  private readonly streetHandlers = new Map<number, (lines: StreetLines) => void>();

  /** Street centrelines of tile `t` of a chunk file, for the look-around graph. */
  streets(url: string, key: number, t: number): Promise<StreetLines> {
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.streetHandlers.set(id, resolve);
      this.workers[Math.abs(key) % this.workers.length]!.postMessage({ type: 'streets', id, url, t } satisfies WorkerRequest);
    });
  }

  /** Bazaar and station points and walking speeds for the generated life slots (slots.ts). */
  setContext(context: SlotContext, walk: [number, number]): void {
    for (const worker of this.workers) worker.postMessage({ type: 'context', context, walk } satisfies WorkerRequest);
  }

  /** Landmark outlines for the per-tile pass (footprints.ts), sent to every worker. */
  setLandmarks(outlines: LandmarkOutline[]): void {
    for (const worker of this.workers) worker.postMessage({ type: 'landmarks', outlines } satisfies WorkerRequest);
  }

  cancel(id: number): void {
    this.owner.get(id)?.postMessage({ type: 'cancel', id } satisfies WorkerRequest);
  }

  dispose(): void {
    for (const worker of this.workers) worker.terminate();
    this.handlers.clear();
  }
}
