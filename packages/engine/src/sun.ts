/**
 * The sun over Jaipur (docs/05 section 7): position from the standard solar position equations
 * (the NOAA formulation of Meeus), sunrise, sunset and solar noon for a date, and the time
 * presets. Times are minutes after midnight IST (UTC+05:30, no daylight saving). Solar noon in
 * Jaipur falls after 12:00 IST because the city lies west of the IST meridian (82.5° E); it is
 * computed here, never hard-coded.
 */

export const IST_OFFSET_MIN = 330;
/** Sunrise and sunset: the sun's centre 0.833° below the horizon (refraction and the disc). */
const HORIZON_DEG = -0.833;

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

export interface SunPosition {
  /** Degrees above the horizon (geometric, no refraction). */
  elevation: number;
  /** Degrees clockwise from north. */
  azimuth: number;
}

/** Parse "YYYY-MM-DD" to a day count (days since 1970-01-01 UTC). */
export function dayNumber(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1) / 86_400_000;
}

/** Declination (degrees) and equation of time (minutes) at a UTC instant. */
function solar(day: number, utcMinutes: number): { decl: number; eqTime: number } {
  const jd = day + 2440587.5 + utcMinutes / 1440;
  const t = (jd - 2451545) / 36525;
  const l0 = (((280.46646 + t * (36000.76983 + t * 0.0003032)) % 360) + 360) % 360;
  const m = 357.52911 + t * (35999.05029 - 0.0001537 * t);
  const e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const c =
    Math.sin(rad(m)) * (1.914602 - t * (0.004817 + 0.000014 * t)) +
    Math.sin(rad(2 * m)) * (0.019993 - 0.000101 * t) +
    Math.sin(rad(3 * m)) * 0.000289;
  const omega = 125.04 - 1934.136 * t;
  const lambda = l0 + c - 0.00569 - 0.00478 * Math.sin(rad(omega));
  const eps0 = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60;
  const eps = eps0 + 0.00256 * Math.cos(rad(omega));
  const decl = deg(Math.asin(Math.sin(rad(eps)) * Math.sin(rad(lambda))));
  const y = Math.tan(rad(eps / 2)) ** 2;
  const eqTime =
    4 *
    deg(
      y * Math.sin(2 * rad(l0)) -
        2 * e * Math.sin(rad(m)) +
        4 * e * y * Math.sin(rad(m)) * Math.cos(2 * rad(l0)) -
        0.5 * y * y * Math.sin(4 * rad(l0)) -
        1.25 * e * e * Math.sin(2 * rad(m)),
    );
  return { decl, eqTime };
}

/** Where the sun stands at `minutesIST` on `date` for an observer at lat, lon (degrees). */
export function sunPosition(date: string, minutesIST: number, lat: number, lon: number): SunPosition {
  const day = dayNumber(date);
  const utc = minutesIST - IST_OFFSET_MIN;
  const { decl, eqTime } = solar(day, utc);
  const trueSolar = utc + eqTime + 4 * lon;
  const hourAngle = trueSolar / 4 - 180;
  const cosZenith =
    Math.sin(rad(lat)) * Math.sin(rad(decl)) + Math.cos(rad(lat)) * Math.cos(rad(decl)) * Math.cos(rad(hourAngle));
  const zenith = Math.acos(Math.min(1, Math.max(-1, cosZenith)));
  const azimuth =
    (deg(
      Math.atan2(
        Math.sin(rad(hourAngle)),
        Math.cos(rad(hourAngle)) * Math.sin(rad(lat)) - Math.tan(rad(decl)) * Math.cos(rad(lat)),
      ),
    ) + 180 + 360) % 360;
  return { elevation: 90 - deg(zenith), azimuth };
}

/** Solar noon in minutes IST (two passes so the equation of time is taken at noon itself). */
export function solarNoon(date: string, lon: number): number {
  const day = dayNumber(date);
  let utc = 720 - 4 * lon;
  for (let pass = 0; pass < 2; pass++) utc = 720 - 4 * lon - solar(day, utc).eqTime;
  return utc + IST_OFFSET_MIN;
}

/** Sunrise and sunset in minutes IST, or null in polar day or night (never in Jaipur). */
export function sunriseSunset(date: string, lat: number, lon: number): { sunrise: number; sunset: number } | null {
  const day = dayNumber(date);
  const noonIST = solarNoon(date, lon);
  const at = (guess: number, sign: -1 | 1): number | null => {
    let t = guess;
    for (let pass = 0; pass < 3; pass++) {
      const { decl, eqTime } = solar(day, t - IST_OFFSET_MIN);
      const cosH =
        (Math.sin(rad(HORIZON_DEG)) - Math.sin(rad(lat)) * Math.sin(rad(decl))) /
        (Math.cos(rad(lat)) * Math.cos(rad(decl)));
      if (cosH < -1 || cosH > 1) return null;
      const h = deg(Math.acos(cosH));
      t = 720 - 4 * lon - eqTime + sign * 4 * h + IST_OFFSET_MIN;
    }
    return t;
  };
  const sunrise = at(noonIST - 360, -1);
  const sunset = at(noonIST + 360, 1);
  return sunrise === null || sunset === null ? null : { sunrise, sunset };
}

export const TIME_PRESETS = ['sunrise', 'midday', 'golden', 'night'] as const;
export type TimePreset = (typeof TIME_PRESETS)[number];

export interface PresetConfig {
  sunrise_offset_min: number;
  golden_hour_offset_min: number;
  night: string;
}

/** docs/05 section 7: Sunrise = sunrise + 20 min, Midday = solar noon, Golden hour = sunset - 45
 * min, Night = 21:00, with the offsets read from the manifest (config/city.yaml sun.presets). */
export function presetMinutes(preset: TimePreset, date: string, lat: number, lon: number, config: PresetConfig): number {
  const times = sunriseSunset(date, lat, lon);
  switch (preset) {
    case 'sunrise':
      return Math.round((times?.sunrise ?? 360) + config.sunrise_offset_min);
    case 'midday':
      return Math.round(solarNoon(date, lon));
    case 'golden':
      return Math.round((times?.sunset ?? 1080) + config.golden_hour_offset_min);
    case 'night': {
      const [h, m] = config.night.split(':').map(Number);
      return (h ?? 21) * 60 + (m ?? 0);
    }
  }
}

/** Unit vector toward the sun in scene axes (x east, y up, z south). */
export function sunVector(position: SunPosition): [number, number, number] {
  const el = rad(position.elevation);
  const az = rad(position.azimuth);
  return [Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)];
}

/** "07:17" for 437 minutes. */
export function clock(minutes: number): string {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}
