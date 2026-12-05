import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildingCard, humanise, nearestStation, placeCard, roadCard, searchScore, type PlaceDetails } from './cards';
import { ROAD_BRIDGE, type TileRoads } from './jtc1';
import { lookFor } from './look';
import { decodePick, PICK_KIND } from './pick';
import { placeRankFor } from './places';
import { streakOffsets } from './rain';
import { buildRoadMeshes } from './roads';
import { mixState, stateOf, Weather, weatherLook, WEATHER_IDS, type WeatherConfig } from './weather';

// The weather presets come from config/realism.yaml, through the manifest in the app. Read the
// file here so the tests follow the config.
function realismWeather(): WeatherConfig {
  const text = readFileSync(resolve(__dirname, '../../../config/realism.yaml'), 'utf8');
  const num = (re: RegExp) => Number(re.exec(text)?.[1]);
  const presets = {} as WeatherConfig['presets'];
  for (const id of WEATHER_IDS) {
    const line = new RegExp(`${id}:\\s*\\{([^}]*)\\}`).exec(text)?.[1] ?? '';
    const field = (k: string) => new RegExp(`${k}:\\s*([\\w.]+)`).exec(line)?.[1] ?? '';
    presets[id] = {
      sun: Number(field('sun')), sky: field('sky'), fog: Number(field('fog')), fog_tint: field('fog_tint'),
      shadow_softness: Number(field('shadow_softness')), wetness_target: Number(field('wetness_target')),
      rain: field('rain') === 'true', cloud_shadows: field('cloud_shadows') === 'true',
    };
  }
  return {
    default: 'clear',
    transition_s: num(/transition_s:\s*([\d.]+)/),
    presets,
    wetness: { ramp_up_s: num(/ramp_up_s:\s*([\d.]+)/), dry_out_s: num(/dry_out_s:\s*([\d.]+)/), albedo_factor_at_full: 0.7, puddle_threshold: 0.55 },
    rain: { box_m: [60, 40, 60], streaks_by_tier: { lite: 0, high: 9000 }, fall_speed_m_s: 9, wind_m_s: [1.5, 0, 0.8], splash_radius_m: 25 },
    reactions: { traffic_speed_factor: 0.8, pedestrians_outdoors_factor: 0.6, umbrella_share: 0.35, headlights_on: true, kites_off: true },
  };
}

describe('weather (docs/16 section 1)', () => {
  const config = realismWeather();

  it('reads the four presets from config', () => {
    expect(config.transition_s).toBe(8);
    expect(config.presets.light_rain.rain).toBe(true);
    expect(config.presets.clear.wetness_target).toBe(0);
  });

  it('cross-fades over the transition and never snaps', () => {
    const w = new Weather(config);
    w.set('overcast', 100);
    const start = w.state(100);
    const mid = w.state(104);
    const end = w.state(108);
    expect(start.sun).toBeCloseTo(config.presets.clear.sun);
    expect(mid.sun).toBeLessThan(start.sun);
    expect(mid.sun).toBeGreaterThan(end.sun);
    expect(end.sun).toBeCloseTo(config.presets.overcast.sun);
    expect(mixState(start, end, 0.5).sun).toBeCloseTo((start.sun + end.sun) / 2);
  });

  it('wets over the ramp time in rain and dries over the dry-out time after', () => {
    const w = new Weather(config);
    w.set('light_rain', 0);
    for (let t = 0; t < config.wetness.ramp_up_s / 2; t++) w.step(1);
    expect(w.wetness).toBeCloseTo(config.presets.light_rain.wetness_target / 2, 2);
    for (let t = 0; t < config.wetness.ramp_up_s; t++) w.step(1);
    expect(w.wetness).toBeCloseTo(config.presets.light_rain.wetness_target);
    w.set('clear', 200);
    for (let t = 0; t < config.wetness.dry_out_s / 2; t++) w.step(1);
    expect(w.wetness).toBeGreaterThan(0);
    for (let t = 0; t < config.wetness.dry_out_s; t++) w.step(1);
    expect(w.wetness).toBe(0);
  });

  it('dims the sun, greys the sky and thickens the haze in rain', () => {
    const look = lookFor(40);
    const rain = weatherLook(look, stateOf(config.presets.light_rain, config.presets.clear.fog));
    const clear = weatherLook(look, stateOf(config.presets.clear, config.presets.clear.fog));
    expect(rain.sunColor[0]).toBeLessThan(clear.sunColor[0]);
    expect(rain.fogDensity).toBeGreaterThan(clear.fogDensity);
    const sat = (c: number[]) => Math.max(...c) - Math.min(...c);
    expect(sat(rain.zenith)).toBeLessThan(sat(clear.zenith));
    expect(clear.sunColor).toEqual(look.sunColor);
  });

  it('places rain streaks the same way on every visit, inside the box', () => {
    const a = streakOffsets(100, [60, 40, 60]);
    expect(a).toEqual(streakOffsets(100, [60, 40, 60]));
    for (let i = 0; i < 100; i++) {
      expect(a[i * 4]!).toBeLessThan(60);
      expect(a[i * 4 + 1]!).toBeLessThan(40);
    }
  });
});

describe('picking', () => {
  it('decodes kind, tile and index', () => {
    // kind 2 (road), tile 1234, index 300
    const tile = 1234;
    const index = 300;
    const bytes = [(PICK_KIND.road << 4) | (tile >> 8), tile & 255, index >> 8, index & 255];
    expect(decodePick(bytes)).toEqual({ kind: 'road', tile, index });
    expect(decodePick([0, 0, 0, 0])).toBeNull();
  });
});

describe('road pieces and bridge structures', () => {
  const roads: TileRoads = {
    n: 2,
    cls: new Uint8Array([2, 2]),
    width: new Uint8Array([50, 50]),
    flags: new Uint8Array([0, ROAD_BRIDGE]),
    level: new Int8Array([0, 1]),
    pointCount: new Uint16Array([2, 2]),
    coords: new Int32Array([0, 0, 5000, 0, 0, -300, 1000, -300]),
  };

  it('carries each piece index, class, flags and length for cards', () => {
    const meshes = buildRoadMeshes(roads, 10);
    expect([...new Set(meshes.roads!.piece)]).toEqual([0]);
    expect([...new Set(meshes.bridges!.piece)]).toEqual([1]);
    expect(meshes.pieces![4 + 1]).toBe(ROAD_BRIDGE);
    expect(meshes.lengths![0]).toBeCloseTo(500);
  });

  it('gives a bridge deck sides, parapets and piers', () => {
    const s = buildRoadMeshes(roads, 10).structures!;
    expect(s.index.length).toBeGreaterThan(0);
    // Piers stand on the ground (mode 1); the rest hangs from the deck (mode 0).
    expect([...s.mode].filter((m) => m === 1).length).toBeGreaterThan(0);
    expect(Math.max(...[...s.position].filter((_, i) => i % 3 === 1))).toBeCloseTo(1.1); // parapet
  });
});

describe('cards (docs/16 section 3)', () => {
  const stations = [
    { name: 'Badi Chaupar', status: 'operational', position: [100, 0] as [number, number] },
    { name: 'Durgapura', status: 'under_construction', position: [10, 0] as [number, number] },
  ];
  const details: PlaceDetails = {
    n: 'A Hospital', h: '', x: 0, z: 0, g: 'health', c: 'hospital', a: 'MI Road', p: '+91 1234', w: 'https://example.org/page?x=1',
    d: 'meta', conf: 0.9, band: 'high', id: 'o1', tag: '', b: [10, 2],
  };

  it('shows only open-data fields, a source line and the confidence', () => {
    const card = placeCard('4_4_7', details, stations, '2026-11-18.0');
    expect(card.source).toContain('Overture Maps places 2026-11-18.0');
    expect(card.confidence).toEqual({ band: 'high', value: 0.9 });
    expect(card.fields.find((f) => f.key === 'website')?.value).toBe('example.org/page');
    expect(card.fields.find((f) => f.key === 'nearest_metro')?.value).toBe('Badi Chaupar · 100 m');
    expect(card.building).toEqual({ tile: 10, index: 2 });
    for (const banned of ['rating', 'review', 'price', 'hours', 'photo']) expect(JSON.stringify(card)).not.toContain(banned);
  });

  it('never shows a star classification, only the unconfirmed luxury tag', () => {
    const card = placeCard('1_1_1', { ...details, g: 'hotels', c: 'hotel', tag: 'Luxury hotel' }, stations, 'r');
    expect(card.fields.find((f) => f.key === 'tag')?.value).toBe('tag_luxury_hotel');
    expect(JSON.stringify(card)).not.toMatch(/star/i);
  });

  it('says where a building height came from', () => {
    const card = buildingCard(3, 4, 106, 2, 'other', 0, 0, stations, 'r');
    expect(card.fields[0]).toEqual({ key: 'height', value: 10.6, unit: 'm' });
    expect(card.fields[1]?.value).toBe('source_satellite');
    expect(card.source).toContain('Google Open Buildings');
  });

  it('names roads and bridges from the map, and calls unnamed ones by class', () => {
    const named = roadCard(1, 2, { cls: 'primary', flags: 4, widthM: 14, lengthM: 300 }, { name: 'Tripolia Bazaar', nameHi: '', structure: 0, segmentM: 274 }, 0, 0, 'r');
    expect(named.title).toBe('Tripolia Bazaar');
    expect(named.fields.find((f) => f.key === 'one_way')?.value).toBe('yes');
    const flyover = roadCard(1, 3, { cls: 'primary', flags: ROAD_BRIDGE, widthM: 14, lengthM: 900 }, { name: 'Durgapura Flyover', nameHi: '', structure: 1, segmentM: 1177 }, 0, 0, 'r');
    expect(flyover.kind).toBe('bridge');
    expect(flyover.typeKey).toBe('structure_flyover');
    const unnamed = roadCard(1, 4, { cls: 'residential', flags: 0, widthM: 6, lengthM: 80 }, null, 0, 0, 'r');
    expect(unnamed.title).toBe('');
    expect(unnamed.typeKey).toBe('road_class_residential');
  });

  it('finds the nearest operational station and humanises categories', () => {
    expect(nearestStation(stations, 0, 0)?.name).toBe('Badi Chaupar');
    expect(humanise('hindu_place_of_worship')).toBe('Hindu place of worship');
  });

  it('ranks search hits: start of name, then start of a word, then anywhere', () => {
    expect(searchScore('Hawa Mahal', 'hawa')).toBe(3);
    expect(searchScore('Old Hawa Mahal', 'hawa')).toBe(2);
    expect(searchScore('Chawa', 'hawa')).toBe(1);
    expect(searchScore('Amer', 'hawa')).toBe(0);
  });

  it('shows fewer place icons the higher the eye', () => {
    expect(placeRankFor(8000)).toBe(1);
    expect(placeRankFor(4000)).toBe(2);
    expect(placeRankFor(500)).toBe(3);
  });
});
