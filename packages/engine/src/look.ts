/**
 * Light, sky and haze as a function of the sun (docs/05 section 7). All of it is generated and
 * listed as such in About. Colours are written in sRGB for reading and converted to linear here;
 * every material reads the result through the shared uniforms (shaders.ts).
 *
 * Scene tokens: the Walled City pink is the same value as `--jaipur-pink` in
 * apps/web/src/tokens.css (a web test checks they agree).
 */

export const JAIPUR_PINK = '#c9786a';
export const JAIPUR_PINK_STRENGTH = 0.55;

export type RGB = [number, number, number];

export function srgbToLinear(hex: string): RGB {
  const n = Number.parseInt(hex.replace('#', ''), 16);
  const channel = (v: number) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return [channel((n >> 16) & 255), channel((n >> 8) & 255), channel(n & 255)];
}

const mixRGB = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const scale = (a: RGB, k: number): RGB => [a[0] * k, a[1] * k, a[2] * k];

export const smoothstep = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

interface Key {
  el: number;
  zenith: string;
  horizon: string;
  sun: string;
  /** Sun intensity in the shaders' units (1 = a clear Jaipur midday). */
  sunI: number;
  /** Haze: optical depth per metre near the ground. */
  haze: number;
  exposure: number;
}

// Keyframes by sun elevation (degrees). Warm, dusty haze by day; cool, clearer air at night.
const KEYS: Key[] = [
  { el: -18, zenith: '#03060d', horizon: '#0a1020', sun: '#000000', sunI: 0, haze: 1 / 52000, exposure: 2.6 },
  { el: -9, zenith: '#060c1c', horizon: '#141c34', sun: '#000000', sunI: 0, haze: 1 / 48000, exposure: 2.4 },
  { el: -4, zenith: '#14224a', horizon: '#4a4a66', sun: '#000000', sunI: 0, haze: 1 / 40000, exposure: 1.9 },
  { el: -0.5, zenith: '#2c4677', horizon: '#c98a6a', sun: '#ff7a3a', sunI: 0.15, haze: 1 / 30000, exposure: 1.45 },
  { el: 4, zenith: '#4a6fa6', horizon: '#eeb27e', sun: '#ff9d55', sunI: 0.55, haze: 1 / 26000, exposure: 1.15 },
  { el: 12, zenith: '#5b84bb', horizon: '#e9cfa8', sun: '#ffd6a6', sunI: 0.85, haze: 1 / 26000, exposure: 1.0 },
  { el: 25, zenith: '#5f8cc5', horizon: '#e4d6bf', sun: '#fff0dc', sunI: 1.0, haze: 1 / 27000, exposure: 0.95 },
  { el: 90, zenith: '#5a8bc9', horizon: '#e2d8c6', sun: '#fff6ec', sunI: 1.05, haze: 1 / 28000, exposure: 0.92 },
];

export interface Look {
  sunColor: RGB;
  zenith: RGB;
  horizon: RGB;
  fogColor: RGB;
  skyAmbient: RGB;
  groundAmbient: RGB;
  /** Haze optical depth per metre at ground level. */
  fogDensity: number;
  /** 0 by day, 1 at night: lit windows, street glow, headlights. */
  night: number;
  /** Stars fade in below -6 degrees. */
  stars: number;
  exposure: number;
}

/** The look for a sun elevation in degrees. Monotonic in brightness across the day. */
export function lookFor(elevation: number): Look {
  const el = Math.min(90, Math.max(-18, elevation));
  let k = 0;
  while (k < KEYS.length - 2 && el > KEYS[k + 1]!.el) k++;
  const a = KEYS[k]!;
  const b = KEYS[k + 1]!;
  const t = smoothstep(0, 1, (el - a.el) / (b.el - a.el));
  const zenith = mixRGB(srgbToLinear(a.zenith), srgbToLinear(b.zenith), t);
  const horizon = mixRGB(srgbToLinear(a.horizon), srgbToLinear(b.horizon), t);
  const sunI = a.sunI + (b.sunI - a.sunI) * t;
  const sunColor = scale(mixRGB(srgbToLinear(a.sun), srgbToLinear(b.sun), t), sunI * 2.4);
  const night = smoothstep(1, -7, elevation);
  // Moonlight and the city's own sky glow keep the night readable (generated).
  const moon = scale(srgbToLinear('#2a3550'), 0.9 * night);
  // Skylight comes from the whole dome: half zenith, half the bright horizon.
  const dome = mixRGB(zenith, horizon, 0.5);
  const skyAmbient: RGB = [dome[0] * 1.15 + moon[0], dome[1] * 1.15 + moon[1], dome[2] * 1.15 + moon[2]];
  const groundAmbient = mixRGB(scale(horizon, 0.55), scale(moon, 0.6), night);
  return {
    sunColor,
    zenith,
    horizon,
    fogColor: horizon,
    skyAmbient,
    groundAmbient,
    fogDensity: a.haze + (b.haze - a.haze) * t,
    night,
    stars: smoothstep(-6, -12, elevation),
    exposure: a.exposure + (b.exposure - a.exposure) * t,
  };
}

/** Share of windows lit at `minutesIST` for a building class (docs/05 section 8): rises at dusk,
 * falls through the night. Generated, not data. */
export function litFraction(minutesIST: number, night: number, cls: 'home' | 'work'): number {
  const h = (((minutesIST / 60) % 24) + 24) % 24;
  // Hours after 18:00, wrapping past midnight.
  const late = h >= 12 ? h - 18 : h + 6;
  const evening = cls === 'home' ? 0.55 : 0.4;
  const fall = cls === 'home' ? 0.06 : 0.07;
  const base = Math.max(0.08, evening - Math.max(0, late - 3) * fall);
  return night * base;
}
