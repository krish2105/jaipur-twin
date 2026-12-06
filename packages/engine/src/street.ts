/**
 * Street-level look-around (docs/16 section 7): the camera at eye height on a point of the mapped
 * road network, turned by dragging (or, if the visitor turns it on, the phone's motion sensor), and
 * stepped along the road graph by a click in the direction to go or the arrow keys. A mini-map
 * shows the streets around and the heading. Positions are real (OpenStreetMap centrelines via
 * Overture); what the street looks like is the stylised model, and About says so.
 */

import { subdivide } from './roads';

export interface StreetGraph {
  x: number[];
  z: number[];
  links: number[][];
}

/** Bearing in degrees (0 north, 90 east) to a scene direction (x east, z south). */
export function bearingVector(bearing: number): [number, number] {
  const r = (bearing * Math.PI) / 180;
  return [Math.sin(r), -Math.cos(r)];
}

/** Scene direction to a bearing in degrees [0, 360). */
export function bearingOf(dx: number, dz: number): number {
  return ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360;
}

/**
 * A graph from street centrelines (x, z pairs in scene metres): lines are cut into pieces of at
 * most `stepM`, and points closer than `snapM` (junctions, tile seams) become one node. Pure.
 */
export function buildStreetGraph(lines: number[][], stepM = 12, snapM = 1.5): StreetGraph {
  const g: StreetGraph = { x: [], z: [], links: [] };
  const index = new Map<string, number>();
  const node = (x: number, z: number): number => {
    const kx = Math.round(x / snapM);
    const kz = Math.round(z / snapM);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const hit = index.get(`${kx + dx},${kz + dz}`);
        if (hit !== undefined && Math.hypot(g.x[hit]! - x, g.z[hit]! - z) <= snapM) return hit;
      }
    }
    const id = g.x.length;
    g.x.push(x);
    g.z.push(z);
    g.links.push([]);
    index.set(`${kx},${kz}`, id);
    return id;
  };
  for (const line of lines) {
    const pts = subdivide(line, stepM);
    let prev = -1;
    for (let i = 0; i + 1 < pts.length; i += 2) {
      const id = node(pts[i]!, pts[i + 1]!);
      if (prev >= 0 && prev !== id && !g.links[prev]!.includes(id)) {
        g.links[prev]!.push(id);
        g.links[id]!.push(prev);
      }
      prev = id;
    }
  }
  return g;
}

/** The node nearest a point, and how far it is. */
export function nearestNode(g: StreetGraph, x: number, z: number): { node: number; d: number } | null {
  let best: { node: number; d: number } | null = null;
  for (let i = 0; i < g.x.length; i++) {
    if (!g.links[i]!.length) continue;
    const d = Math.hypot(g.x[i]! - x, g.z[i]! - z);
    if (!best || d < best.d) best = { node: i, d };
  }
  return best;
}

/** The bearing of the street at a node closest to `bearing` (to face along it on arrival). Pure. */
export function alongStreet(g: StreetGraph, node: number, bearing: number): number {
  let best = bearing;
  let bestDiff = Infinity;
  for (const n of g.links[node] ?? []) {
    const b = bearingOf(g.x[n]! - g.x[node]!, g.z[n]! - g.z[node]!);
    const diff = Math.abs(((b - bearing + 540) % 360) - 180);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = b;
    }
  }
  return best;
}

/** Turn allowed for a step, degrees off the heading. */
const STEP_CONE = 75;
/** A step walks at least this far, unless it reaches a junction or a dead end first. */
export const STEP_MIN_M = 8;

/**
 * One step from `from` towards `bearing`: the link best aligned with it (within STEP_CONE), then
 * straight on until STEP_MIN_M is walked or a junction is reached. Null when no street goes that
 * way. Pure.
 */
export function stepAlong(g: StreetGraph, from: number, bearing: number): number | null {
  const [hx, hz] = bearingVector(bearing);
  let best = -1;
  let bestCos = Math.cos((STEP_CONE * Math.PI) / 180);
  for (const n of g.links[from] ?? []) {
    const dx = g.x[n]! - g.x[from]!;
    const dz = g.z[n]! - g.z[from]!;
    const len = Math.hypot(dx, dz) || 1;
    const c = (dx * hx + dz * hz) / len;
    if (c > bestCos) {
      bestCos = c;
      best = n;
    }
  }
  if (best < 0) return null;
  let prev = from;
  let at = best;
  let walked = Math.hypot(g.x[at]! - g.x[from]!, g.z[at]! - g.z[from]!);
  while (walked < STEP_MIN_M && g.links[at]!.length === 2) {
    const next = g.links[at]!.find((n) => n !== prev)!;
    walked += Math.hypot(g.x[next]! - g.x[at]!, g.z[next]! - g.z[at]!);
    prev = at;
    at = next;
  }
  return at;
}

export interface StreetOptions {
  pitchLimit: number;
  /** The engine is told to redraw, exit or step. */
  onExit: () => void;
  onChange: () => void;
}

const MINI_PX = 168;
const MINI_RADIUS_M = 140;
const STEP_SECONDS = 0.45;

export class StreetView {
  active = false;
  graph: StreetGraph = { x: [], z: [], links: [] };
  node = -1;
  /** Shown position (moves smoothly to the node), bearing and pitch in degrees. */
  x = 0;
  z = 0;
  bearing = 0;
  pitch = 0;
  steps = 0;
  private from = { x: 0, z: 0, t: 1 };
  private readonly mini: HTMLCanvasElement;
  private readonly cleanup: (() => void)[] = [];
  private drag: { x: number; y: number; moved: number; bearing: number; pitch: number } | null = null;
  private gyro: ((e: DeviceOrientationEvent) => void) | null = null;
  private gyroOffset: number | null = null;
  private miniDirty = true;

  constructor(
    private readonly element: HTMLCanvasElement,
    parent: HTMLElement,
    private readonly options: StreetOptions,
  ) {
    this.mini = document.createElement('canvas');
    this.mini.className = 'jt-minimap';
    this.mini.width = MINI_PX * 2;
    this.mini.height = MINI_PX * 2;
    this.mini.setAttribute('role', 'img');
    this.mini.setAttribute('aria-label', 'Mini-map: streets around you and the way you face');
    // The host page places the mini-map with the `jt-minimap` class (it knows its own panels).
    Object.assign(this.mini.style, {
      position: 'absolute', width: `${MINI_PX}px`, height: `${MINI_PX}px`,
      borderRadius: '50%', display: 'none', pointerEvents: 'none', zIndex: '3',
    });
    parent.appendChild(this.mini);
    const on = <K extends keyof HTMLElementEventMap>(target: HTMLElement | Window, type: K, listener: (event: HTMLElementEventMap[K]) => void) => {
      target.addEventListener(type, listener as EventListener);
      this.cleanup.push(() => target.removeEventListener(type, listener as EventListener));
    };
    on(element, 'pointerdown', (e) => this.down(e));
    on(element, 'pointermove', (e) => this.move(e));
    on(element, 'pointerup', (e) => this.up(e));
    on(element, 'keydown', (e) => this.key(e));
  }

  enter(graph: StreetGraph, node: number, bearing: number): void {
    this.graph = graph;
    this.node = node;
    this.x = graph.x[node]!;
    this.z = graph.z[node]!;
    this.from = { x: this.x, z: this.z, t: 1 };
    this.bearing = bearing;
    this.pitch = 0;
    this.steps = 0;
    this.active = true;
    this.mini.style.display = 'block';
    this.miniDirty = true;
    this.element.focus({ preventScroll: true });
  }

  exit(): void {
    this.active = false;
    this.mini.style.display = 'none';
    void this.setGyro(false);
  }

  /** Step towards a bearing (default: straight ahead). Returns false when no street goes there. */
  step(bearing = this.bearing): boolean {
    if (!this.active) return false;
    const next = stepAlong(this.graph, this.node, bearing);
    if (next === null) return false;
    this.from = { x: this.x, z: this.z, t: 0 };
    this.node = next;
    this.steps++;
    this.miniDirty = true;
    this.options.onChange();
    return true;
  }

  turn(degrees: number): void {
    this.bearing = (((this.bearing + degrees) % 360) + 360) % 360;
    this.miniDirty = true;
    this.options.onChange();
  }

  look(bearing: number, pitch: number): void {
    this.bearing = ((bearing % 360) + 360) % 360;
    this.pitch = Math.max(-this.options.pitchLimit, Math.min(this.options.pitchLimit, pitch));
    this.miniDirty = true;
    this.options.onChange();
  }

  /** Move the shown position towards the node; true while moving. */
  tick(dt: number, reducedMotion: boolean): boolean {
    if (!this.active) return false;
    const tx = this.graph.x[this.node]!;
    const tz = this.graph.z[this.node]!;
    if (this.from.t < 1) {
      this.from.t = reducedMotion ? 1 : Math.min(1, this.from.t + dt / STEP_SECONDS);
      const k = this.from.t * this.from.t * (3 - 2 * this.from.t);
      this.x = this.from.x + (tx - this.from.x) * k;
      this.z = this.from.z + (tz - this.from.z) * k;
      this.miniDirty = true;
    } else {
      this.x = tx;
      this.z = tz;
    }
    if (this.miniDirty) this.drawMini();
    return this.from.t < 1;
  }

  /** Opt in to the motion sensor (asks permission where the browser requires it). */
  async setGyro(on: boolean): Promise<boolean> {
    if (this.gyro) {
      window.removeEventListener('deviceorientation', this.gyro);
      this.gyro = null;
    }
    if (!on) return false;
    const D = (globalThis as { DeviceOrientationEvent?: { requestPermission?: () => Promise<string> } }).DeviceOrientationEvent;
    if (!D) return false;
    if (typeof D.requestPermission === 'function') {
      try {
        if ((await D.requestPermission()) !== 'granted') return false;
      } catch {
        return false;
      }
    }
    this.gyroOffset = null;
    this.gyro = (e: DeviceOrientationEvent) => {
      if (e.alpha === null || e.beta === null) return;
      const heading = 360 - e.alpha;
      this.gyroOffset ??= this.bearing - heading;
      this.look(heading + this.gyroOffset, e.beta - 90);
    };
    window.addEventListener('deviceorientation', this.gyro);
    return true;
  }

  get gyroOn(): boolean {
    return this.gyro !== null;
  }

  private down(e: PointerEvent): void {
    if (!this.active || e.button !== 0) return;
    this.element.setPointerCapture(e.pointerId);
    this.drag = { x: e.clientX, y: e.clientY, moved: 0, bearing: this.bearing, pitch: this.pitch };
  }

  private move(e: PointerEvent): void {
    if (!this.active || !this.drag) return;
    const dx = e.clientX - this.drag.x;
    const dy = e.clientY - this.drag.y;
    this.drag.moved = Math.max(this.drag.moved, Math.hypot(dx, dy));
    // Grab the view: dragging right turns left, about a field of view per canvas width.
    const perPx = 70 / Math.max(1, this.element.clientWidth);
    this.look(this.drag.bearing - dx * perPx * 1.2, this.drag.pitch + dy * perPx);
  }

  private up(e: PointerEvent): void {
    if (!this.active || !this.drag) return;
    // A fingertip drifts a few pixels during a tap; a mouse click hardly moves.
    const click = this.drag.moved < (e.pointerType === 'touch' ? 10 : 5);
    this.drag = null;
    if (!click) return;
    // A click steps towards where it points (horizontally).
    const w = Math.max(1, this.element.clientWidth);
    const h = Math.max(1, this.element.clientHeight);
    const rect = this.element.getBoundingClientRect();
    const u = (e.clientX - rect.left) / w - 0.5;
    const hfov = (2 * Math.atan(Math.tan((70 * Math.PI) / 360) * (w / h)) * 180) / Math.PI;
    this.step(this.bearing + u * hfov);
  }

  private key(e: KeyboardEvent): void {
    if (!this.active) return;
    const k = e.key.toLowerCase();
    if (k === 'arrowup' || k === 'w') this.step();
    else if (k === 'arrowdown' || k === 's') this.step(this.bearing + 180);
    else if (k === 'arrowleft' || k === 'a') this.turn(-30);
    else if (k === 'arrowright' || k === 'd') this.turn(30);
    else if (k === 'escape') this.options.onExit();
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  /** North-up mini-map: the streets within MINI_RADIUS_M and a cone for the heading. */
  private drawMini(): void {
    this.miniDirty = false;
    const c = this.mini.getContext('2d');
    if (!c) return;
    const s = this.mini.width;
    const k = s / 2 / MINI_RADIUS_M;
    c.clearRect(0, 0, s, s);
    c.save();
    c.beginPath();
    c.arc(s / 2, s / 2, s / 2 - 2, 0, Math.PI * 2);
    c.fillStyle = 'rgba(20, 18, 24, 0.78)';
    c.fill();
    c.clip();
    c.strokeStyle = 'rgba(236, 230, 221, 0.8)';
    c.lineWidth = 3;
    c.beginPath();
    const g = this.graph;
    for (let i = 0; i < g.x.length; i++) {
      const ax = (g.x[i]! - this.x) * k + s / 2;
      const az = (g.z[i]! - this.z) * k + s / 2;
      if (Math.abs(ax - s / 2) > s || Math.abs(az - s / 2) > s) continue;
      for (const n of g.links[i]!) {
        if (n < i) continue;
        c.moveTo(ax, az);
        c.lineTo((g.x[n]! - this.x) * k + s / 2, (g.z[n]! - this.z) * k + s / 2);
      }
    }
    c.stroke();
    const r = (this.bearing * Math.PI) / 180;
    c.fillStyle = 'rgba(232, 120, 90, 0.55)';
    c.beginPath();
    c.moveTo(s / 2, s / 2);
    c.arc(s / 2, s / 2, s * 0.32, r - Math.PI / 2 - 0.55, r - Math.PI / 2 + 0.55);
    c.closePath();
    c.fill();
    c.fillStyle = '#e8785a';
    c.beginPath();
    c.arc(s / 2, s / 2, 7, 0, Math.PI * 2);
    c.fill();
    c.restore();
    c.fillStyle = 'rgba(236, 230, 221, 0.9)';
    c.font = '600 22px system-ui, sans-serif';
    c.textAlign = 'center';
    c.fillText('N', s / 2, 26);
  }

  dispose(): void {
    void this.setGyro(false);
    for (const undo of this.cleanup) undo();
    this.mini.remove();
  }
}
