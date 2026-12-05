/**
 * Labels (docs/05 section 12): HTML text projected every frame, culled by rank against the eye
 * height and by screen-space collision (higher rank wins), fading in and out. English or Hindi
 * from labels.json; Hindi falls back to English when the map has no Hindi name. The shell styles
 * the `.jt-label` classes; the engine only places them.
 */

import { Matrix4, Vector4, type PerspectiveCamera } from 'three';

export type LabelLayerId = 'labels' | 'wards' | 'walledCity' | 'metro';

export interface LabelItem {
  text: string;
  textHi: string;
  x: number;
  z: number;
  kind: string;
  /** 1 = most important. */
  rank: number;
  /** Metres above the ground the label hangs. */
  lift: number;
  layer: LabelLayerId;
  /** A landmark id: clicking the label flies there. */
  target?: string;
}

/** Highest rank shown at an eye height (metres above the ground). Pure, for tests. */
export function maxRankFor(eye: number): number {
  if (eye > 15_000) return 1;
  if (eye > 6000) return 2;
  if (eye > 2500) return 3;
  return 5;
}

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Greedy placement: keep each box that overlaps none kept before it. Input in priority order. */
export function placeBoxes(boxes: Box[], margin = 4): boolean[] {
  const kept: Box[] = [];
  return boxes.map((b) => {
    const hit = kept.some((k) => b.x0 < k.x1 + margin && b.x1 + margin > k.x0 && b.y0 < k.y1 + margin && b.y1 + margin > k.y0);
    if (!hit) kept.push(b);
    return !hit;
  });
}

const MAX_SHOWN = 48;
const FADE_MS = 400;

export class LabelLayer {
  readonly root: HTMLDivElement;
  private items: LabelItem[] = [];
  private lang: 'en' | 'hi' = 'en';
  private layers: Record<LabelLayerId, boolean> = { labels: true, wards: false, walledCity: true, metro: true };
  private readonly elements = new Map<number, { el: HTMLDivElement; seen: number; text: string }>();
  private readonly projView = new Matrix4();
  private readonly v = new Vector4();
  onClick: ((target: string) => void) | null = null;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'jt-labels';
    this.root.setAttribute('aria-hidden', 'true');
    Object.assign(this.root.style, { position: 'absolute', inset: '0', overflow: 'hidden', pointerEvents: 'none' });
    parent.appendChild(this.root);
  }

  setItems(items: LabelItem[]): void {
    this.items = items;
    for (const { el } of this.elements.values()) el.remove();
    this.elements.clear();
  }

  setLanguage(lang: 'en' | 'hi'): void {
    this.lang = lang;
  }

  setLayer(id: LabelLayerId, on: boolean): void {
    this.layers[id] = on;
  }

  private textOf(item: LabelItem): string {
    return this.lang === 'hi' && item.textHi ? item.textHi : item.text;
  }

  update(camera: PerspectiveCamera, width: number, height: number, eye: number, heightAt: (x: number, z: number) => number, now: number): void {
    this.projView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const maxRank = maxRankFor(eye);
    const reach = Math.min(25_000, Math.max(3000, eye * 9));
    const cx = camera.position.x;
    const cz = camera.position.z;
    const candidates: { i: number; sx: number; sy: number; d: number; rank: number }[] = [];
    for (const [i, item] of this.items.entries()) {
      if (!this.layers[item.layer]) continue;
      const rank = item.layer === 'wards' ? 3 : item.rank;
      if (rank > maxRank) continue;
      const d = Math.hypot(item.x - cx, item.z - cz);
      if (d > reach) continue;
      this.v.set(item.x, heightAt(item.x, item.z) + item.lift, item.z, 1).applyMatrix4(this.projView);
      if (this.v.w <= 0) continue;
      const sx = ((this.v.x / this.v.w) * 0.5 + 0.5) * width;
      const sy = (1 - ((this.v.y / this.v.w) * 0.5 + 0.5)) * height;
      // Keep clear of the notice bar at the top and the edges.
      if (sx < -50 || sx > width + 50 || sy < 64 || sy > height + 30) continue;
      candidates.push({ i, sx, sy, d, rank });
    }
    candidates.sort((a, b) => a.rank - b.rank || a.d - b.d);
    const shown = candidates.slice(0, MAX_SHOWN * 2);
    const charW = this.lang === 'hi' ? 8.4 : 7.2;
    const boxes = shown.map((c) => {
      const w = this.textOf(this.items[c.i]!).length * charW + 16;
      return { x0: c.sx - w / 2, y0: c.sy - 26, x1: c.sx + w / 2, y1: c.sy };
    });
    const keep = placeBoxes(boxes);
    let count = 0;
    for (const [k, c] of shown.entries()) {
      if (!keep[k] || count >= MAX_SHOWN) continue;
      count++;
      const item = this.items[c.i]!;
      let entry = this.elements.get(c.i);
      const text = this.textOf(item);
      if (!entry) {
        const el = document.createElement('div');
        el.className = `jt-label jt-label--${item.kind}`;
        el.style.position = 'absolute';
        el.style.left = '0';
        el.style.top = '0';
        el.style.opacity = '0';
        el.style.transition = `opacity ${FADE_MS}ms`;
        if (item.target) {
          el.style.pointerEvents = 'auto';
          el.style.cursor = 'pointer';
          el.addEventListener('click', () => this.onClick?.(item.target!));
        }
        this.root.appendChild(el);
        entry = { el, seen: now, text: '' };
        this.elements.set(c.i, entry);
      }
      if (entry.text !== text) {
        entry.el.textContent = text;
        entry.el.lang = this.lang === 'hi' && item.textHi ? 'hi' : 'en';
        entry.text = text;
      }
      entry.seen = now;
      entry.el.style.transform = `translate3d(${c.sx.toFixed(1)}px, ${c.sy.toFixed(1)}px, 0) translate(-50%, -100%)`;
      entry.el.style.opacity = '1';
    }
    for (const [i, entry] of this.elements) {
      if (entry.seen === now) continue;
      entry.el.style.opacity = '0';
      if (now - entry.seen > FADE_MS) {
        entry.el.remove();
        this.elements.delete(i);
      }
    }
  }

  /** Labels on screen now, for tests and the probe. */
  visible(): string[] {
    return [...this.elements.values()].filter((e) => e.el.style.opacity === '1').map((e) => e.text);
  }

  dispose(): void {
    this.root.remove();
    this.elements.clear();
  }
}
