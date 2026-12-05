/** Display formats (CLAUDE.md "Style"): Indian digit grouping, metres and kilometres. */

const indian = new Intl.NumberFormat('en-IN');

/** 594244 -> "5,94,244". */
export function indianNumber(value: number): string {
  return indian.format(Math.round(value));
}

/** Eye height: metres under 1 km, kilometres with one decimal above. */
export function distance(metres: number): string {
  return metres < 1000 ? `${Math.round(metres)} m` : `${(metres / 1000).toFixed(1)} km`;
}

/** Latitude and longitude to 4 decimals with hemisphere letters. */
export function latLon(lat: number, lon: number): string {
  const ns = lat >= 0 ? 'N' : 'S';
  const ew = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(4)}° ${ns}, ${Math.abs(lon).toFixed(4)}° ${ew}`;
}

// ---- deep link: #lat,lon,eye,bearing,pitch[,time,layers] (docs/05 section 5) ----

export const LAYER_LETTERS = { labels: 'L', wards: 'W', walledCity: 'C', metro: 'M', region: 'R' } as const;
export type LinkLayer = keyof typeof LAYER_LETTERS;

export interface LinkView {
  lat: number;
  lon: number;
  eye: number;
  bearing: number;
  pitch: number;
  /** Minutes after midnight IST. */
  time?: number;
  /** Layers that are on. */
  layers?: LinkLayer[];
}

/** "17:09" for 1029 minutes. */
export function clock(minutes: number): string {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

export function formatLink(v: LinkView): string {
  let link = `#${v.lat.toFixed(5)},${v.lon.toFixed(5)},${Math.round(v.eye)},${Math.round(v.bearing)},${Math.round(v.pitch)}`;
  if (v.time !== undefined) {
    link += `,${clock(v.time).replace(':', '')}`;
    if (v.layers) link += `,${v.layers.map((l) => LAYER_LETTERS[l]).join('') || '-'}`;
  }
  return link;
}

/** Null for anything that is not five finite numbers in range. Time and layers are optional. */
export function parseLink(hash: string): LinkView | null {
  const all = hash.replace(/^#/, '').split(',');
  const parts = all.slice(0, 5).map(Number);
  if (parts.length < 5 || parts.some((p) => !Number.isFinite(p))) return null;
  const [lat = 0, lon = 0, eye = 0, bearing = 0, pitch = 0] = parts;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180 || eye <= 0) return null;
  const view: LinkView = { lat, lon, eye, bearing, pitch };
  const time = all[5];
  if (time && /^\d{4}$/.test(time)) {
    const minutes = Number(time.slice(0, 2)) * 60 + Number(time.slice(2));
    if (minutes < 1440) view.time = minutes;
  }
  const layers = all[6];
  if (layers !== undefined && /^([LWCMR]*|-)$/.test(layers)) {
    view.layers = (Object.keys(LAYER_LETTERS) as LinkLayer[]).filter((l) => layers.includes(LAYER_LETTERS[l]));
  }
  return view;
}
