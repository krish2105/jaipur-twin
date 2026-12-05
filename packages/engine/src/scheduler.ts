/**
 * Which building tiles to load, in what order, and which to evict (docs/05 section 4).
 *
 * Wanted: tiles with buildings, inside the frustum and within the tier's radius (horizontal
 * distance from the camera to the tile's rectangle), ordered by distance / (1 + buildings) so
 * dense tiles near the camera come first. Loading is grouped by chunk file, at most 4 in flight.
 * Eviction: least recently wanted first, until the resident bytes fit the tier's budget.
 */

export interface TileInfo {
  id: number;
  tx: number;
  ty: number;
  cx: number;
  cy: number;
  /** Index inside the chunk file. */
  t: number;
  count: number;
  /** Scene rectangle: x from minX to maxX, z from minZ to maxZ. */
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  /** Terrain range plus the tallest building allowance. */
  minY: number;
  maxY: number;
}

export const MAX_IN_FLIGHT = 4;

export function distanceToTile(tile: TileInfo, x: number, z: number): number {
  const dx = Math.max(tile.minX - x, 0, x - tile.maxX);
  const dz = Math.max(tile.minZ - z, 0, z - tile.maxZ);
  return Math.hypot(dx, dz);
}

export interface Wanted {
  tile: TileInfo;
  priority: number;
}

export function wantedTiles(
  tiles: readonly TileInfo[],
  x: number,
  z: number,
  radius: number,
  visible: (tile: TileInfo) => boolean,
): Wanted[] {
  const out: Wanted[] = [];
  for (const tile of tiles) {
    if (tile.count === 0) continue;
    const distance = distanceToTile(tile, x, z);
    if (distance > radius || !visible(tile)) continue;
    out.push({ tile, priority: distance / (1 + tile.count) });
  }
  return out.sort((a, b) => a.priority - b.priority);
}

export interface ChunkRequest {
  cx: number;
  cy: number;
  tiles: number[];
  priority: number;
}

/** Group the wanted tiles that still need loading by chunk file, best chunk first. */
export function chunkRequests(
  wanted: readonly Wanted[],
  needsLoad: (tile: TileInfo) => boolean,
): ChunkRequest[] {
  const byChunk = new Map<string, ChunkRequest>();
  for (const { tile, priority } of wanted) {
    if (!needsLoad(tile)) continue;
    const key = `${tile.cx},${tile.cy}`;
    const request = byChunk.get(key);
    if (request) {
      request.tiles.push(tile.t);
      request.priority = Math.min(request.priority, priority);
    } else {
      byChunk.set(key, { cx: tile.cx, cy: tile.cy, tiles: [tile.t], priority });
    }
  }
  return [...byChunk.values()].sort((a, b) => a.priority - b.priority);
}

export interface Resident {
  id: number;
  bytes: number;
  /** Time the tile was last in the wanted set. */
  lastWanted: number;
}

/** Ids to evict, oldest first, until the total fits `budget`. Wanted-now tiles are kept. */
export function evictions(resident: readonly Resident[], budget: number, now: number): number[] {
  let total = resident.reduce((sum, r) => sum + r.bytes, 0);
  if (total <= budget) return [];
  const out: number[] = [];
  const candidates = resident.filter((r) => r.lastWanted < now).sort((a, b) => a.lastWanted - b.lastWanted);
  for (const r of candidates) {
    if (total <= budget) break;
    out.push(r.id);
    total -= r.bytes;
  }
  return out;
}
