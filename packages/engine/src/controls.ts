/**
 * Map-style input (docs/05 section 5): left-drag pan on the ground, wheel or pinch zoom toward the
 * cursor, right-drag or Ctrl-drag rotate and tilt, two-finger twist, WASD fly with Q / E for
 * height and Shift for speed. Arrow keys and + / - work too, so the canvas is keyboard-usable.
 */

import { moveRelative, zoomAbout, type View } from './view';

export interface ControlHost {
  getView(): View;
  setView(view: View): void;
  /** The ground point under a canvas pixel, or null when the ray misses (above the horizon). */
  groundAt(clientX: number, clientY: number, planeY?: number): { x: number; z: number } | null;
  /** Height of the ground plane under the current view. */
  groundY(): number;
  /** Any user input: cancels a flight, hides the first-visit hint. */
  onInput(): void;
}

const ROTATE_DEG_PER_PX = 0.25;
const TILT_DEG_PER_PX = 0.2;
const KEY_SPEED = 0.6; // view distances per second
const KEY_ZOOM = 1.1; // e-folds per second
const MOVE_KEYS = new Set(['w', 'a', 's', 'd', 'q', 'e', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', '+', '=', '-', '_']);

interface Pointer {
  x: number;
  y: number;
}

export class MapControls {
  private readonly pointers = new Map<number, Pointer>();
  private mode: 'none' | 'pan' | 'rotate' | 'touch' = 'none';
  private panAnchor: { x: number; z: number; y: number } | null = null;
  private last: Pointer = { x: 0, y: 0 };
  private touchStart: { distance: number; angle: number; mid: Pointer } | null = null;
  private readonly keys = new Set<string>();
  private shift = false;
  private readonly cleanup: (() => void)[] = [];
  /** Off while the street-level view owns the canvas. */
  enabled = true;

  constructor(
    private readonly element: HTMLElement,
    private readonly host: ControlHost,
  ) {
    const on = <K extends keyof HTMLElementEventMap>(
      target: HTMLElement | Window,
      type: K,
      listener: (event: HTMLElementEventMap[K]) => void,
      options?: AddEventListenerOptions,
    ) => {
      target.addEventListener(type, listener as EventListener, options);
      this.cleanup.push(() => target.removeEventListener(type, listener as EventListener, options));
    };
    element.style.touchAction = 'none';
    on(element, 'pointerdown', (e) => this.enabled && this.down(e));
    on(element, 'pointermove', (e) => this.enabled && this.move(e));
    on(element, 'pointerup', (e) => this.enabled && this.up(e));
    on(element, 'pointercancel', (e) => this.enabled && this.up(e));
    on(element, 'wheel', (e) => this.enabled && this.wheel(e), { passive: false });
    on(element, 'contextmenu', (e) => e.preventDefault());
    on(element, 'keydown', (e) => this.enabled && this.key(e, true));
    on(element, 'keyup', (e) => this.key(e, false));
    on(window, 'blur', () => this.keys.clear());
  }

  private down(e: PointerEvent): void {
    this.element.setPointerCapture(e.pointerId);
    this.element.focus({ preventScroll: true });
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.host.onInput();
    if (this.pointers.size === 2) {
      this.mode = 'touch';
      this.touchStart = this.touchGeometry();
      return;
    }
    this.last = { x: e.clientX, y: e.clientY };
    if (e.button === 2 || (e.button === 0 && (e.ctrlKey || e.metaKey))) {
      this.mode = 'rotate';
    } else if (e.button === 0) {
      const y = this.host.groundY();
      const hit = this.host.groundAt(e.clientX, e.clientY, y);
      this.panAnchor = hit ? { ...hit, y } : null;
      this.mode = hit ? 'pan' : 'none';
    }
  }

  private move(e: PointerEvent): void {
    if (!this.pointers.has(e.pointerId)) return;
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const view = this.host.getView();
    if (this.mode === 'pan' && this.panAnchor) {
      const hit = this.host.groundAt(e.clientX, e.clientY, this.panAnchor.y);
      if (hit) {
        this.host.setView({ ...view, x: view.x + this.panAnchor.x - hit.x, z: view.z + this.panAnchor.z - hit.z });
      }
    } else if (this.mode === 'rotate') {
      const dx = e.clientX - this.last.x;
      const dy = e.clientY - this.last.y;
      this.host.setView({ ...view, bearing: view.bearing - dx * ROTATE_DEG_PER_PX, pitch: view.pitch + dy * TILT_DEG_PER_PX });
      this.last = { x: e.clientX, y: e.clientY };
    } else if (this.mode === 'touch' && this.touchStart) {
      const now = this.touchGeometry();
      if (!now) return;
      const anchor = this.host.groundAt(now.mid.x, now.mid.y);
      let next: View = { ...view, bearing: view.bearing - ((now.angle - this.touchStart.angle) * 180) / Math.PI };
      if (anchor) next = zoomAbout(next, this.touchStart.distance / now.distance, anchor);
      next = { ...next, pitch: next.pitch + (now.mid.y - this.touchStart.mid.y) * TILT_DEG_PER_PX * 0.5 };
      this.host.setView(next);
      this.touchStart = now;
    }
  }

  private up(e: PointerEvent): void {
    this.pointers.delete(e.pointerId);
    if (this.element.hasPointerCapture(e.pointerId)) this.element.releasePointerCapture(e.pointerId);
    if (this.pointers.size === 0) {
      this.mode = 'none';
      this.panAnchor = null;
      this.touchStart = null;
    } else if (this.pointers.size === 1) {
      // One finger left after a pinch: carry on panning from where it is.
      const [rest] = [...this.pointers.values()];
      if (!rest) return;
      const y = this.host.groundY();
      const hit = this.host.groundAt(rest.x, rest.y, y);
      this.panAnchor = hit ? { ...hit, y } : null;
      this.mode = hit ? 'pan' : 'none';
    }
  }

  private touchGeometry(): { distance: number; angle: number; mid: Pointer } | null {
    const [a, b] = [...this.pointers.values()];
    if (!a || !b) return null;
    return {
      distance: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)),
      angle: Math.atan2(b.y - a.y, b.x - a.x),
      mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    };
  }

  private wheel(e: WheelEvent): void {
    e.preventDefault();
    this.host.onInput();
    const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
    const factor = Math.exp(Math.max(-1, Math.min(1, delta * 0.0015)));
    const anchor = this.host.groundAt(e.clientX, e.clientY) ?? this.host.getView();
    this.host.setView(zoomAbout(this.host.getView(), factor, anchor));
  }

  private key(e: KeyboardEvent, pressed: boolean): void {
    const key = e.key.toLowerCase();
    this.shift = e.shiftKey;
    if (!MOVE_KEYS.has(key)) return;
    e.preventDefault();
    if (pressed) {
      this.keys.add(key);
      this.host.onInput();
    } else this.keys.delete(key);
  }

  /** Apply held keys for `dt` seconds. Returns true when the view moved. */
  tick(dt: number): boolean {
    if (this.keys.size === 0) return false;
    const has = (...k: string[]) => k.some((x) => this.keys.has(x));
    let view = this.host.getView();
    const speed = view.distance * KEY_SPEED * (this.shift ? 3 : 1) * dt;
    const forward = (has('w', 'arrowup') ? 1 : 0) - (has('s', 'arrowdown') ? 1 : 0);
    const right = (has('d', 'arrowright') ? 1 : 0) - (has('a', 'arrowleft') ? 1 : 0);
    if (forward || right) view = moveRelative(view, right * speed, forward * speed);
    const up = (has('e', '-', '_') ? 1 : 0) - (has('q', '+', '=') ? 1 : 0);
    if (up) view = { ...view, distance: view.distance * Math.exp(up * KEY_ZOOM * dt * (this.shift ? 3 : 1)) };
    this.host.setView(view);
    return true;
  }

  dispose(): void {
    for (const undo of this.cleanup) undo();
  }
}
