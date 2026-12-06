import { useEffect, type RefObject } from 'react';

/**
 * Panels whose measured edges position the others. The top controls wrap onto one to three rows
 * with the window width and the language, and the dock and timeline change height the same way,
 * so fixed offsets cannot keep panels apart; app.css reads these variables instead (docs/09).
 */
const MEASURED =
  '.notice, .title-card, .controls, .places-bar, .readout, .camera, .ef-rail, .ef-travel, .dock, .ef-timeline';

function shown(el: Element): DOMRect | null {
  const r = el.getBoundingClientRect();
  if (r.width < 1 || r.height < 1) return null;
  return getComputedStyle(el).visibility === 'hidden' ? null : r;
}

/** Edges in px from the top-left of the app; 0 when the panel is not on screen. */
export function hudEdges(app: HTMLElement): Record<string, number> {
  const rects = (sel: string) => [...app.querySelectorAll(sel)].map(shown).filter((r): r is DOMRect => r !== null);
  const max = (sel: string, edge: 'bottom' | 'right') => Math.max(0, ...rects(sel).map((r) => r[edge]));
  const tops = rects('.dock, .ef-timeline').map((r) => r.top);
  const controls = rects('.controls')[0];
  return {
    '--notice-bottom': max('.notice', 'bottom'),
    '--tl-bottom': max('.title-card', 'bottom'),
    '--tl-right': max('.title-card', 'right'),
    '--tr-bottom': max('.controls', 'bottom'),
    '--tr-left': controls ? controls.left : app.clientWidth,
    '--places-bottom': max('.places-bar', 'bottom'),
    '--readout-bottom': max('.readout', 'bottom'),
    '--camera-bottom': max('.camera', 'bottom'),
    '--rail-bottom': max('.ef-rail, .ef-travel', 'bottom'),
    '--bottom-h': tops.length ? app.clientHeight - Math.min(...tops) : 0,
  };
}

/** Keeps the edge variables on `root` current as panels mount, resize, wrap or change language. */
export function useHudLayout(root: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const app = root.current;
    if (!app) return;
    let frame = 0;
    // Panels move when the variables change (the places bar follows the controls), so measure
    // again until nothing changes; a few passes always settle because panels only move down.
    const apply = (pass: number) => {
      let changed = false;
      for (const [name, value] of Object.entries(hudEdges(app))) {
        const px = `${Math.round(value)}px`;
        if (app.style.getPropertyValue(name) !== px) {
          app.style.setProperty(name, px);
          changed = true;
        }
      }
      if (changed && pass < 4) frame = requestAnimationFrame(() => apply(pass + 1));
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => apply(0));
    };
    const sizes = new ResizeObserver(schedule);
    const mounts = new MutationObserver(() => watch());
    // Panels are children of the app or of the EventFlow workspace; nothing deeper is watched,
    // so the map's labels moving every frame never trigger a measurement.
    const watch = () => {
      sizes.disconnect();
      sizes.observe(app);
      for (const el of app.querySelectorAll(MEASURED)) sizes.observe(el);
      for (const host of [app, ...app.querySelectorAll('.ef')]) mounts.observe(host, { childList: true });
      schedule();
    };
    watch();
    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      mounts.disconnect();
    };
  }, [root]);
}
