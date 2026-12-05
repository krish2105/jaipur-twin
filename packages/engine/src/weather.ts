/**
 * Weather (docs/16 section 1): the presets clear, haze, overcast and light_rain from
 * config/realism.yaml (carried in manifest.realism.weather), cross-faded over `transition_s`, and
 * one global wetness that rises over `ramp_up_s` of rain and dries over `dry_out_s`. Everything
 * here is generated and listed in About. Pure logic: the engine turns the state into uniforms.
 */

export const WEATHER_IDS = ['clear', 'haze', 'overcast', 'light_rain'] as const;
export type WeatherId = (typeof WEATHER_IDS)[number];

export interface WeatherPreset {
  sun: number;
  sky: string;
  fog: number;
  fog_tint: string;
  shadow_softness: number;
  wetness_target: number;
  rain: boolean;
  cloud_shadows: boolean;
}

export interface WeatherConfig {
  default: WeatherId;
  transition_s: number;
  presets: Record<WeatherId, WeatherPreset>;
  wetness: { ramp_up_s: number; dry_out_s: number; albedo_factor_at_full: number; puddle_threshold: number };
  rain: { box_m: number[]; streaks_by_tier: Record<string, number>; fall_speed_m_s: number; wind_m_s: number[]; splash_radius_m: number };
  reactions: { traffic_speed_factor: number; pedestrians_outdoors_factor: number; umbrella_share: number; headlights_on: boolean; kites_off: boolean };
}

/** The continuous values a preset stands for; cross-fades interpolate these. */
export interface WeatherState {
  /** Multiplies the sun's light. */
  sun: number;
  /** Multiplies the haze density, relative to clear. */
  fog: number;
  /** 0 warm (as the clear sky gives it), 1 neutral grey, -1 cool grey. */
  tint: number;
  /** How far the sky goes toward a grey dome (0 analytic, 1 grey). */
  grey: number;
  /** Extra darkening of the dome (dark grey for rain). */
  dark: number;
  /** Cloud layer cover in the sky, 0 to 1. */
  clouds: number;
  /** 0 sharp shadows, 1 none. */
  softness: number;
  /** Rain streaks and reactions, 0 to 1. */
  rain: number;
  /** Moving cloud shadows on the ground (clear and haze days). */
  cloudShadows: number;
}

const SKY: Record<string, { grey: number; dark: number; clouds: number }> = {
  analytic: { grey: 0, dark: 0, clouds: 0.08 },
  pale_warm: { grey: 0.3, dark: 0, clouds: 0.12 },
  grey_dome: { grey: 0.85, dark: 0.15, clouds: 0.75 },
  dark_grey: { grey: 0.95, dark: 0.45, clouds: 0.9 },
};
const TINT: Record<string, number> = { warm: 0, neutral: 1, cool: -1 };

export function stateOf(preset: WeatherPreset, clearFog: number): WeatherState {
  const sky = SKY[preset.sky] ?? SKY.analytic!;
  return {
    sun: preset.sun,
    fog: preset.fog / clearFog,
    tint: TINT[preset.fog_tint] ?? 0,
    grey: sky.grey,
    dark: sky.dark,
    clouds: sky.clouds,
    softness: preset.shadow_softness,
    rain: preset.rain ? 1 : 0,
    cloudShadows: preset.cloud_shadows ? 1 : 0,
  };
}

export function mixState(a: WeatherState, b: WeatherState, t: number): WeatherState {
  const out = { ...a };
  for (const key of Object.keys(a) as (keyof WeatherState)[]) out[key] = a[key] + (b[key] - a[key]) * t;
  return out;
}

export class Weather {
  id: WeatherId;
  private from: WeatherState;
  private to: WeatherState;
  private started = -Infinity;
  /** 0 dry to 1 soaked. */
  wetness = 0;

  constructor(private readonly config: WeatherConfig) {
    this.id = config.default;
    this.from = this.to = this.presetState(this.id);
  }

  private presetState(id: WeatherId): WeatherState {
    return stateOf(this.config.presets[id], this.config.presets.clear.fog);
  }

  /** Change preset; `instant` skips the cross-fade (deep links, tests). */
  set(id: WeatherId, nowS: number, instant = false): void {
    if (!this.config.presets[id]) return;
    this.from = instant ? this.presetState(id) : this.state(nowS);
    this.to = this.presetState(id);
    this.started = instant ? -Infinity : nowS;
    this.id = id;
    if (instant) this.wetness = this.config.presets[id].wetness_target;
  }

  /** The cross-faded state at `nowS` seconds. */
  state(nowS: number): WeatherState {
    const t = Math.min(1, Math.max(0, (nowS - this.started) / this.config.transition_s));
    const eased = t * t * (3 - 2 * t);
    return mixState(this.from, this.to, eased);
  }

  /** Advance wetness by `dtS` seconds of scene time: up while it rains, drying after. */
  step(dtS: number): number {
    const target = this.config.presets[this.id].wetness_target;
    const w = this.config.wetness;
    if (this.wetness < target) this.wetness = Math.min(target, this.wetness + (dtS * target) / w.ramp_up_s);
    else if (this.wetness > target) {
      // From the wettest preset to dry in dry_out_s (docs/16: "decays over 3 minutes").
      const wettest = Math.max(...Object.values(this.config.presets).map((p) => p.wetness_target), 0.01);
      this.wetness = Math.max(target, this.wetness - (dtS * wettest) / w.dry_out_s);
    }
    return this.wetness;
  }

  get reactions(): WeatherConfig['reactions'] {
    return this.config.reactions;
  }

  get rainConfig(): WeatherConfig['rain'] {
    return this.config.rain;
  }

  get wetConfig(): WeatherConfig['wetness'] {
    return this.config.wetness;
  }
}

type RGB = [number, number, number];

/** The day's look (look.ts) under a weather state: dimmer sun, greyer sky, thicker or cooler
 * haze, softer shadows, a little more exposure under cloud. Pure, for tests. */
export function weatherLook<L extends { sunColor: RGB; zenith: RGB; horizon: RGB; fogColor: RGB; skyAmbient: RGB; groundAmbient: RGB; fogDensity: number; exposure: number }>(
  look: L,
  w: WeatherState,
): L {
  const lum = (c: RGB) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const scale = (a: RGB, k: number): RGB => [a[0] * k, a[1] * k, a[2] * k];
  // Grey for the dome and the haze: the horizon's brightness, cooled when the tint is cool.
  const cool: RGB = w.tint < 0 ? [0.9, 0.96, 1.06] : [1, 1, 1];
  const g = lum(look.horizon) * (1 - w.dark);
  const grey: RGB = [g * cool[0], g * cool[1], g * cool[2]];
  const tintAmount = Math.min(1, Math.abs(w.tint)) * 0.7;
  const fogGrey: RGB = scale(cool, lum(look.fogColor) * (1 - w.dark * 0.5));
  const lift = 1 + (1 - w.sun) * 0.5; // diffuse skylight under cloud
  return {
    ...look,
    sunColor: scale(look.sunColor, w.sun),
    zenith: mix(look.zenith, scale(grey, 0.92), w.grey),
    horizon: mix(look.horizon, grey, w.grey),
    fogColor: mix(look.fogColor, fogGrey, Math.max(tintAmount, w.grey * 0.8)),
    skyAmbient: mix(scale(look.skyAmbient, lift), scale(grey, lift * 1.1), w.grey * 0.5),
    groundAmbient: scale(look.groundAmbient, lift),
    fogDensity: look.fogDensity * w.fog,
    exposure: look.exposure * (1 + (1 - w.sun) * 0.3),
  };
}
