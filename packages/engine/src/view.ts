/**
 * The map camera's state and its geometry (docs/05 section 5). Pure maths, no DOM.
 *
 * A view looks at a ground point (x, z) from `distance` metres away, facing `bearing` degrees
 * clockwise from north, tilted `pitch` degrees below the horizon (5 = skimming, 85 = top-down).
 */

export const PITCH_MIN = 5;
export const PITCH_MAX = 85;
export const DISTANCE_MIN = 25;
export const DISTANCE_MAX = 160_000;
/** The camera never goes below the terrain plus this much. */
export const CLEARANCE_M = 2;

export interface View {
  x: number;
  z: number;
  distance: number;
  bearing: number;
  pitch: number;
}

export function clampView(v: View, bounds?: { minX: number; maxX: number; minZ: number; maxZ: number }): View {
  const bearing = ((v.bearing % 360) + 360) % 360;
  return {
    x: bounds ? Math.min(Math.max(v.x, bounds.minX), bounds.maxX) : v.x,
    z: bounds ? Math.min(Math.max(v.z, bounds.minZ), bounds.maxZ) : v.z,
    distance: Math.min(Math.max(v.distance, DISTANCE_MIN), DISTANCE_MAX),
    bearing,
    pitch: Math.min(Math.max(v.pitch, PITCH_MIN), PITCH_MAX),
  };
}

const RAD = Math.PI / 180;

/** Unit vector of the facing direction on the ground, scene axes (north is -z). */
export function facing(bearing: number): { x: number; z: number } {
  return { x: Math.sin(bearing * RAD), z: -Math.cos(bearing * RAD) };
}

/** Camera position for a view whose ground point sits at height `groundY`. */
export function eyeOf(v: View, groundY: number): { x: number; y: number; z: number } {
  const f = facing(v.bearing);
  const horizontal = v.distance * Math.cos(v.pitch * RAD);
  return {
    x: v.x - f.x * horizontal,
    y: groundY + v.distance * Math.sin(v.pitch * RAD),
    z: v.z - f.z * horizontal,
  };
}

/** Move the ground point by a screen-relative step: `right` and `forward` in metres. */
export function moveRelative(v: View, right: number, forward: number): View {
  const f = facing(v.bearing);
  // Right of the facing direction is (−f.z, f.x) in scene axes.
  return { ...v, x: v.x + f.x * forward - f.z * right, z: v.z + f.z * forward + f.x * right };
}

/** Zoom by `factor` (< 1 closer) keeping the ground point `anchor` under the cursor. */
export function zoomAbout(v: View, factor: number, anchor: { x: number; z: number }): View {
  const distance = Math.min(Math.max(v.distance * factor, DISTANCE_MIN), DISTANCE_MAX);
  const applied = distance / v.distance;
  return {
    ...v,
    distance,
    x: anchor.x + (v.x - anchor.x) * applied,
    z: anchor.z + (v.z - anchor.z) * applied,
  };
}

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/** Fly-to duration: 1.2 to 2.5 s by how far the ground point moves (docs/05 section 5). */
export function flightSeconds(a: View, b: View): number {
  const d = Math.hypot(b.x - a.x, b.z - a.z) + Math.abs(Math.log(b.distance / a.distance)) * 1500;
  return Math.min(2.5, 1.2 + d / 8000);
}

/** The view at fraction t of an eased arc from a to b: it rises in the middle of a long move. */
export function arcView(a: View, b: View, t: number): View {
  const k = ease(Math.min(Math.max(t, 0), 1));
  const span = Math.hypot(b.x - a.x, b.z - a.z);
  const lift = Math.sin(Math.PI * k) * span * 0.35;
  let turn = b.bearing - a.bearing;
  if (turn > 180) turn -= 360;
  if (turn < -180) turn += 360;
  return {
    x: a.x + (b.x - a.x) * k,
    z: a.z + (b.z - a.z) * k,
    distance: Math.exp(Math.log(a.distance) * (1 - k) + Math.log(b.distance) * k) + lift,
    bearing: (((a.bearing + turn * k) % 360) + 360) % 360,
    pitch: a.pitch + (b.pitch - a.pitch) * k,
  };
}
