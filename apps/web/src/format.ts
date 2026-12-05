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

// ---- deep link: #lat,lon,eye,bearing,pitch (docs/05 section 5) ----

export interface LinkView {
  lat: number;
  lon: number;
  eye: number;
  bearing: number;
  pitch: number;
}

export function formatLink(v: LinkView): string {
  return `#${v.lat.toFixed(5)},${v.lon.toFixed(5)},${Math.round(v.eye)},${Math.round(v.bearing)},${Math.round(v.pitch)}`;
}

/** Null for anything that is not five finite numbers in range. */
export function parseLink(hash: string): LinkView | null {
  const parts = hash.replace(/^#/, '').split(',').slice(0, 5).map(Number);
  if (parts.length < 5 || parts.some((p) => !Number.isFinite(p))) return null;
  const [lat = 0, lon = 0, eye = 0, bearing = 0, pitch = 0] = parts;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180 || eye <= 0) return null;
  return { lat, lon, eye, bearing, pitch };
}
