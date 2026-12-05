import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { clock, presetMinutes, solarNoon, sunPosition, sunriseSunset, sunVector } from './sun';

// The published almanac for Jaipur, with its source, lives in config/city.yaml (sun.almanac).
const city = readFileSync(resolve(__dirname, '../../../config/city.yaml'), 'utf8');
const location = /location: \{ lat: ([\d.]+), lon: ([\d.]+) \}/.exec(city);
const LAT = Number(location?.[1]);
const LON = Number(location?.[2]);
const days = [...city.matchAll(/\{ date: "([\d-]+)", sunrise: "([\d:]+)", sunset: "([\d:]+)", solar_noon: "([\d:]+)"/g)].map((m) => ({
  date: m[1]!, sunrise: m[2]!, sunset: m[3]!, noon: m[4]!,
}));
const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

describe('sun over Jaipur', () => {
  it('reads the almanac from config', () => {
    expect(LAT).toBeCloseTo(26.9);
    expect(LON).toBeCloseTo(75.8);
    expect(days.length).toBeGreaterThanOrEqual(3);
  });

  it.each(days)('matches the published sunrise, sunset and solar noon on $date within 3 minutes', (day) => {
    const times = sunriseSunset(day.date, LAT, LON)!;
    // The almanac lists whole minutes, so allow its own half-minute of rounding on top of 3.
    expect(Math.abs(times.sunrise - minutes(day.sunrise))).toBeLessThanOrEqual(3.5);
    expect(Math.abs(times.sunset - minutes(day.sunset))).toBeLessThanOrEqual(3.5);
    expect(Math.abs(solarNoon(day.date, LON) - minutes(day.noon))).toBeLessThanOrEqual(3.5);
  });

  it('puts solar noon after 12:00 IST (Jaipur is west of 82.5 E)', () => {
    for (const day of days) expect(solarNoon(day.date, LON)).toBeGreaterThan(720);
  });

  it('has the sun due south and highest at solar noon in winter', () => {
    const noon = solarNoon('2027-01-14', LON);
    const at = sunPosition('2027-01-14', noon, LAT, LON);
    expect(at.azimuth).toBeGreaterThan(178);
    expect(at.azimuth).toBeLessThan(182);
    // 90 - latitude - 21.2 (declination on 14 Jan) = about 41.9 degrees
    expect(at.elevation).toBeGreaterThan(41);
    expect(at.elevation).toBeLessThan(43);
    expect(sunPosition('2027-01-14', noon - 60, LAT, LON).elevation).toBeLessThan(at.elevation);
    expect(sunPosition('2027-01-14', noon + 60, LAT, LON).elevation).toBeLessThan(at.elevation);
  });

  it('rises in the south-east in January and is below the horizon at night', () => {
    const { sunrise } = sunriseSunset('2027-01-14', LAT, LON)!;
    const rising = sunPosition('2027-01-14', sunrise + 30, LAT, LON);
    expect(rising.azimuth).toBeGreaterThan(105);
    expect(rising.azimuth).toBeLessThan(125);
    expect(sunPosition('2027-01-14', 21 * 60, LAT, LON).elevation).toBeLessThan(-20);
  });

  it('turns presets into times', () => {
    const config = { sunrise_offset_min: 20, golden_hour_offset_min: -45, night: '21:00' };
    const { sunrise, sunset } = sunriseSunset('2027-01-14', LAT, LON)!;
    expect(presetMinutes('sunrise', '2027-01-14', LAT, LON, config)).toBe(Math.round(sunrise + 20));
    expect(presetMinutes('golden', '2027-01-14', LAT, LON, config)).toBe(Math.round(sunset - 45));
    expect(presetMinutes('midday', '2027-01-14', LAT, LON, config)).toBe(Math.round(solarNoon('2027-01-14', LON)));
    expect(presetMinutes('night', '2027-01-14', LAT, LON, config)).toBe(21 * 60);
  });

  it('points the scene vector at the sun (x east, y up, z south)', () => {
    const [x, y, z] = sunVector({ elevation: 0, azimuth: 90 });
    expect(x).toBeCloseTo(1);
    expect(y).toBeCloseTo(0);
    expect(z).toBeCloseTo(0);
    expect(sunVector({ elevation: 30, azimuth: 180 })[2]).toBeGreaterThan(0); // south is +z
    expect(clock(437)).toBe('07:17');
    expect(clock(1440 + 5)).toBe('00:05');
  });
});
