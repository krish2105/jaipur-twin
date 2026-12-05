/**
 * A small pool of chunk workers: min(4, cores - 1), at least 1 (docs/05 section 4). A chunk file
 * always goes to the same worker, so that worker's file cache serves repeat requests.
 */

import type { TileMesh } from './mesh';
import type { WorkerRequest, WorkerResponse } from './workers/chunk.worker';

export interface LoadHandlers {
  onTile: (t: number, mesh: TileMesh, ms: number) => void;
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

  private receive(message: WorkerResponse): void {
    const handler = this.handlers.get(message.id);
    if (!handler) return;
    if (message.type === 'tile') handler.onTile(message.t, message.mesh, message.ms);
    else {
      this.handlers.delete(message.id);
      this.owner.delete(message.id);
      handler.onDone(message);
    }
  }

  /** Load tiles of one file; `key` picks the worker (same file, same worker). Returns an id. */
  load(url: string, tiles: number[], key: number, keyBase: number, handlers: LoadHandlers): number {
    const id = this.nextId++;
    const worker = this.workers[Math.abs(key) % this.workers.length]!;
    this.handlers.set(id, handlers);
    this.owner.set(id, worker);
    worker.postMessage({ type: 'load', id, url, tiles, keyBase } satisfies WorkerRequest);
    return id;
  }

  cancel(id: number): void {
    this.owner.get(id)?.postMessage({ type: 'cancel', id } satisfies WorkerRequest);
  }

  dispose(): void {
    for (const worker of this.workers) worker.terminate();
    this.handlers.clear();
  }
}
