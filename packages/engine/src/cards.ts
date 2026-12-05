/**
 * Cards (docs/16 section 3.1): what a click shows, built only from the open data in the scene and
 * text the shell translates. Every card has a source line; no card shows a number without one;
 * nothing comes from commercial map services (no ratings, reviews, prices, hours or photos).
 * Pure functions, for tests.
 */

export interface CardField {
  /** An i18n key the shell translates (address, phone, website, height, ...). */
  key: string;
  value: string | number;
  unit?: 'm' | 'km';
  /** The value is itself an i18n key (a class or a yes/no), not data. */
  translate?: boolean;
  href?: string;
}

export interface Card {
  kind: 'place' | 'building' | 'road' | 'bridge' | 'landmark' | 'station';
  ref: string;
  title: string;
  titleHi: string;
  /** i18n key of the type line (a group, a road class, a structure, "building"). */
  typeKey: string;
  /** Data text after the type (a place's category), may be empty. */
  typeText: string;
  fields: CardField[];
  /** The source line, from the data: dataset names, never translated. */
  source: string;
  confidence?: { band: string; value: number };
  x: number;
  z: number;
  building?: { tile: number; index: number };
}

export interface PlaceDetails {
  n: string;
  h: string;
  x: number;
  z: number;
  g: string;
  c: string;
  a: string;
  p: string;
  w: string;
  d: string;
  conf: number;
  band: string;
  id: string;
  tag: string;
  b: [number, number] | null;
}

export interface Station {
  name: string;
  name_hi?: string;
  status: string;
  position: [number, number];
}

/** "hindu_place_of_worship" -> "Hindu place of worship" (data text, shown as given). */
export function humanise(category: string): string {
  const text = category.replace(/_/g, ' ').trim();
  return text ? text[0]!.toUpperCase() + text.slice(1) : '';
}

/** The nearest operational metro station and its distance in metres, or null. */
export function nearestStation(stations: Station[], x: number, z: number): { name: string; nameHi: string; m: number } | null {
  let best: { name: string; nameHi: string; m: number } | null = null;
  for (const s of stations) {
    if (s.status !== 'operational') continue;
    const m = Math.hypot(s.position[0] - x, s.position[1] - z);
    if (!best || m < best.m) best = { name: s.name, nameHi: s.name_hi ?? '', m };
  }
  return best;
}

function metroField(stations: Station[], x: number, z: number): CardField[] {
  const near = nearestStation(stations, x, z);
  return near && near.m < 5000 ? [{ key: 'nearest_metro', value: `${near.name} · ${Math.round(near.m / 10) * 10} m` }] : [];
}

export function placeCard(ref: string, d: PlaceDetails, stations: Station[], release: string): Card {
  const fields: CardField[] = [];
  if (d.tag === 'under_construction') fields.push({ key: 'status', value: 'status_under_construction', translate: true });
  else if (d.tag) fields.push({ key: 'tag', value: d.tag === 'Luxury hotel' ? 'tag_luxury_hotel' : d.tag, translate: d.tag === 'Luxury hotel' });
  if (d.a) fields.push({ key: 'address', value: d.a });
  if (d.p) fields.push({ key: 'phone', value: d.p, href: `tel:${d.p.replace(/[^+\d]/g, '')}` });
  if (d.w) fields.push({ key: 'website', value: d.w.replace(/^https?:\/\//, '').replace(/[?#].*$/, '').replace(/\/$/, ''), href: d.w });
  if (d.c !== 'metro_station') fields.push(...metroField(stations, d.x, d.z));
  const metro = d.c === 'metro_station';
  return {
    kind: metro ? 'station' : 'place',
    ref,
    title: d.n,
    titleHi: d.h,
    typeKey: `group_${d.g}`,
    typeText: metro ? '' : humanise(d.c),
    fields,
    source: metro ? 'OpenStreetMap (metro station)' : `Overture Maps places ${release}${d.d ? `, from ${d.d}` : ''}`,
    confidence: metro ? undefined : { band: d.band, value: d.conf },
    x: d.x,
    z: d.z,
    building: d.b ? { tile: d.b[0], index: d.b[1] } : undefined,
  };
}

export const HEIGHT_SOURCES = ['curated', 'mapped', 'satellite', 'default'] as const;

export function buildingCard(tile: number, index: number, heightDm: number, sourceCode: number, cls: string, x: number, z: number, stations: Station[], release: string): Card {
  const source = HEIGHT_SOURCES[sourceCode] ?? 'default';
  return {
    kind: 'building',
    ref: `b:${tile}:${index}`,
    title: '',
    titleHi: '',
    typeKey: 'building',
    typeText: '',
    fields: [
      { key: 'height', value: Math.round(heightDm) / 10, unit: 'm' },
      { key: 'height_source', value: `source_${source}`, translate: true },
      { key: 'building_class', value: `class_${cls}`, translate: true },
      ...metroField(stations, x, z),
    ],
    source: `Footprint: Overture Maps buildings ${release}. Height: ${source === 'satellite' ? 'Google Open Buildings 2.5D (2023 estimate)' : source === 'mapped' ? 'OpenStreetMap height or floors' : source === 'curated' ? 'a published source' : 'a default (no height known)'}`,
    x,
    z,
    building: { tile, index },
  };
}

export const STRUCTURE_KEYS = ['', 'flyover', 'bridge', 'rail_overbridge', 'rail_bridge', 'underpass', 'rail_tunnel'] as const;

export function roadCard(
  tile: number,
  piece: number,
  info: { cls: string; flags: number; widthM: number; lengthM: number },
  named: { name: string; nameHi: string; structure: number; segmentM: number | null } | null,
  x: number,
  z: number,
  release: string,
): Card {
  const structure = STRUCTURE_KEYS[named?.structure ?? 0] ?? '';
  const isStructure = structure !== '' || (info.flags & 1) !== 0;
  const fields: CardField[] = [];
  if (isStructure) fields.push({ key: 'carries', value: named?.name || `road_class_${info.cls}`, translate: !named?.name });
  fields.push({ key: 'road_class', value: `road_class_${info.cls}`, translate: true });
  fields.push({ key: 'one_way', value: info.flags & 4 ? 'yes' : 'no', translate: true });
  fields.push({ key: 'width', value: Math.round(info.widthM * 10) / 10, unit: 'm' });
  const length = named?.segmentM ?? info.lengthM;
  fields.push({ key: isStructure ? 'length' : 'mapped_length', value: Math.round(length), unit: length >= 1000 ? 'km' : 'm' });
  return {
    kind: isStructure ? 'bridge' : 'road',
    ref: `r:${tile}:${piece}`,
    title: named?.name ?? '',
    titleHi: named?.nameHi ?? '',
    typeKey: isStructure ? `structure_${structure || 'flyover'}` : `road_class_${info.cls}`,
    typeText: '',
    fields,
    source: `Roads: OpenStreetMap via Overture Maps ${release}. Widths without a mapped value are class defaults.`,
    x,
    z,
  };
}

export function landmarkCard(record: { id: string; name: string; name_hi?: string; kind: string; position: [number, number] | null; matched?: { source?: string; id?: string } }, stations: Station[]): Card {
  const [x, z] = record.position ?? [0, 0];
  return {
    kind: 'landmark',
    ref: `l:${record.id}`,
    title: record.name,
    titleHi: record.name_hi ?? '',
    typeKey: `kind_${record.kind}`,
    typeText: '',
    fields: [...metroField(stations, x, z)],
    source: `Name and place: config/landmarks.yaml, placed on the map feature ${record.matched?.id ?? ''} (OpenStreetMap). The 3D model is generated.`,
    x,
    z,
  };
}

/** Normalised words for search. */
export function searchKey(text: string): string {
  return text.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** Score a name against a query: 3 starts with it, 2 a word starts with it, 1 contains it. */
export function searchScore(name: string, query: string): number {
  const n = searchKey(name);
  const q = searchKey(query);
  if (!q) return 0;
  if (n.startsWith(q)) return 3;
  if (n.includes(` ${q}`)) return 2;
  return n.includes(q) ? 1 : 0;
}
