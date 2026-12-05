/**
 * Place icons (docs/16 section 3.4): simple shapes with a glyph, from pois_{cx}_{cy}.json for the
 * chunks near the camera, filtered by the category chips, ranked by zoom and culled where they
 * collide, so they never bury the scene. Hover highlights the place's building; click asks the
 * engine for its card. Places are real (Overture); the icons' look is the project's own.
 */

import { Matrix4, Vector4, type PerspectiveCamera } from 'three';
import { placeBoxes } from './labels';

export interface PlaceGroup {
  id: string;
  label: string;
  label_hi: string;
  glyph: string;
  default_on: boolean;
  chip: boolean;
}

/** One icon: [index in chunk, x, z, group index, rank, name, Hindi name, tile in chunk]. */
export type PlaceIcon = [number, number, number, number, number, string, string, number];

export interface PlaceChunk {
  key: string;
  icons: PlaceIcon[];
  /** "tile:index" of a building -> "t_i" of the place in it. */
  buildings: Record<string, string>;
}

/** Highest rank of icon shown at an eye height (metres above ground). Pure, for tests. */
export function placeRankFor(eye: number): number {
  if (eye > 6000) return 1;
  if (eye > 2500) return 2;
  return 3;
}

const MAX_SHOWN = 60;
const FADE_MS = 300;

export class PlaceLayer {
  readonly root: HTMLDivElement;
  private readonly chunks = new Map<string, PlaceChunk>();
  private on = new Set<string>();
  private lang: 'en' | 'hi' = 'en';
  private readonly elements = new Map<string, { el: HTMLButtonElement; seen: number }>();
  private readonly projView = new Matrix4();
  private readonly v = new Vector4();
  onPick: ((ref: string) => void) | null = null;
  onHover: ((ref: string | null) => void) | null = null;

  constructor(parent: HTMLElement, private readonly groups: PlaceGroup[]) {
    this.root = document.createElement('div');
    this.root.className = 'jt-places';
    Object.assign(this.root.style, { position: 'absolute', inset: '0', overflow: 'hidden', pointerEvents: 'none' });
    parent.appendChild(this.root);
    this.on = new Set(groups.filter((g) => g.default_on && g.chip).map((g) => g.id));
  }

  setGroups(ids: string[]): void {
    this.on = new Set(ids);
  }

  groupsOn(): string[] {
    return [...this.on];
  }

  setLanguage(lang: 'en' | 'hi'): void {
    this.lang = lang;
    for (const { el } of this.elements.values()) el.remove();
    this.elements.clear();
  }

  addChunk(chunk: PlaceChunk): void {
    this.chunks.set(chunk.key, chunk);
  }

  hasChunk(key: string): boolean {
    return this.chunks.has(key);
  }

  chunk(key: string): PlaceChunk | undefined {
    return this.chunks.get(key);
  }

  /** The place standing in a building, if any chunk loaded so far links one. */
  placeInBuilding(chunkKey: string, tile: number, index: number): string | null {
    const ti = this.chunks.get(chunkKey)?.buildings[`${tile}:${index}`];
    return ti === undefined ? null : `${chunkKey}_${ti}`;
  }

  /** What the icon says about a place (name, group, position), for a card before its details. */
  hint(ref: string): { name: string; nameHi: string; group: string; x: number; z: number } | null {
    const [cx, cy, t, i] = ref.split('_');
    const icon = this.chunks.get(`${cx}_${cy}`)?.icons.find((c) => String(c[0]) === i && String(c[7]) === t);
    if (!icon) return null;
    return { name: icon[5], nameHi: icon[6], group: this.groups[icon[3]]?.id ?? 'other', x: icon[1], z: icon[2] };
  }

  update(camera: PerspectiveCamera, width: number, height: number, eye: number, heightAt: (x: number, z: number) => number, now: number): void {
    this.projView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const maxRank = placeRankFor(eye);
    const reach = Math.min(12_000, Math.max(1500, eye * 6));
    const cx = camera.position.x;
    const cz = camera.position.z;
    const candidates: { ref: string; icon: PlaceIcon; sx: number; sy: number; d: number }[] = [];
    for (const chunk of this.chunks.values()) {
      for (const icon of chunk.icons) {
        const group = this.groups[icon[3]];
        if (!group || !this.on.has(group.id) || icon[4] > maxRank) continue;
        const d = Math.hypot(icon[1] - cx, icon[2] - cz);
        if (d > reach) continue;
        this.v.set(icon[1], heightAt(icon[1], icon[2]) + 14, icon[2], 1).applyMatrix4(this.projView);
        if (this.v.w <= 0) continue;
        const sx = ((this.v.x / this.v.w) * 0.5 + 0.5) * width;
        const sy = (1 - ((this.v.y / this.v.w) * 0.5 + 0.5)) * height;
        if (sx < 0 || sx > width || sy < 64 || sy > height) continue;
        candidates.push({ ref: `${chunk.key}_${icon[7]}_${icon[0]}`, icon, sx, sy, d });
      }
    }
    candidates.sort((a, b) => a.icon[4] - b.icon[4] || a.d - b.d);
    const shown = candidates.slice(0, MAX_SHOWN * 2);
    const keep = placeBoxes(shown.map((c) => ({ x0: c.sx - 12, y0: c.sy - 24, x1: c.sx + 12, y1: c.sy })), 2);
    let count = 0;
    for (const [k, c] of shown.entries()) {
      if (!keep[k] || count >= MAX_SHOWN) continue;
      count++;
      let entry = this.elements.get(c.ref);
      if (!entry) {
        const group = this.groups[c.icon[3]]!;
        const el = document.createElement('button');
        el.type = 'button';
        el.className = `jt-place jt-place--${group.id}`;
        el.textContent = group.glyph;
        const name = this.lang === 'hi' && c.icon[6] ? c.icon[6] : c.icon[5];
        el.title = name;
        el.setAttribute('aria-label', name);
        Object.assign(el.style, { position: 'absolute', left: '0', top: '0', pointerEvents: 'auto', opacity: '0', transition: `opacity ${FADE_MS}ms` });
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          this.onPick?.(c.ref);
        });
        el.addEventListener('pointerenter', () => this.onHover?.(c.ref));
        el.addEventListener('pointerleave', () => this.onHover?.(null));
        this.root.appendChild(el);
        entry = { el, seen: now };
        this.elements.set(c.ref, entry);
      }
      entry.seen = now;
      entry.el.style.transform = `translate3d(${c.sx.toFixed(1)}px, ${c.sy.toFixed(1)}px, 0) translate(-50%, -100%)`;
      entry.el.style.opacity = '1';
    }
    for (const [ref, entry] of this.elements) {
      if (entry.seen === now) continue;
      entry.el.style.opacity = '0';
      if (now - entry.seen > FADE_MS) {
        entry.el.remove();
        this.elements.delete(ref);
      }
    }
  }

  visible(): string[] {
    return [...this.elements.entries()].filter(([, e]) => e.el.style.opacity === '1').map(([ref]) => ref);
  }

  dispose(): void {
    this.root.remove();
  }
}
