/**
 * OpenStreetMap services, called only from the server:
 *  - Nominatim for reverse geocoding and explicit (submitted) address search — never autocomplete.
 *  - Overpass for named, mapped places near a point (optional landmark suggestions).
 *
 * Usage-policy compliance (operations.osmfoundation.org/policies/nominatim):
 *  - identifying User-Agent (NOMINATIM_USER_AGENT), no personal data in it,
 *  - at most 1 request/second to Nominatim per server instance (queued),
 *  - results cached in memory; coordinates rounded so nearby taps share cache entries,
 *  - attribution is shown on the map and with every address.
 * Endpoints are configurable so a self-hosted or commercial provider can replace them.
 */

const NOMINATIM = process.env.NOMINATIM_URL?.trim() || "https://nominatim.openstreetmap.org";
// Public Overpass instances listed on the OSM wiki; tried in order with a short timeout each.
const OVERPASS = (process.env.OVERPASS_URLS?.trim() ||
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter,https://overpass-api.de/api/interpreter,https://overpass.private.coffee/api/interpreter")
  .split(",")
  .map((u) => u.trim())
  .filter(Boolean);
const USER_AGENT = process.env.NOMINATIM_USER_AGENT?.trim() || "Boloza/1.0 (civic issue reporting app)";

export interface Place {
  display_name: string;
  lat: number;
  lng: number;
  /** Short readable parts, for the location fields. */
  area: string | null;
  city: string | null;
}

export interface NearbyPlace {
  name: string;
  kind: string;
  distance_m: number;
}

export class GeoError extends Error {
  constructor(public code: "unavailable" | "timeout" | "not_found") {
    super(code);
  }
}

/* ---------- tiny TTL cache ---------- */
const cache = new Map<string, { at: number; value: unknown }>();
const TTL = 24 * 60 * 60 * 1000;
function cached<T>(key: string): T | undefined {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.value as T;
  if (hit) cache.delete(key);
  return undefined;
}
function remember<T>(key: string, value: T): T {
  if (cache.size > 2000) cache.delete(cache.keys().next().value!);
  cache.set(key, { at: Date.now(), value });
  return value;
}

/* ---------- 1 request/second queue for Nominatim ---------- */
let nextSlot = 0;
async function nominatimSlot() {
  const now = Date.now();
  const wait = Math.max(0, nextSlot - now);
  nextSlot = Math.max(now, nextSlot) + 1100;
  if (wait > 8000) throw new GeoError("unavailable"); // too busy: fail fast rather than hang
  if (wait) await new Promise((r) => setTimeout(r, wait));
}

async function getJson(url: string, init: RequestInit = {}, timeoutMs = 8000): Promise<unknown> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal, headers: { "User-Agent": USER_AGENT, Accept: "application/json", ...(init.headers ?? {}) } });
    if (!res.ok) throw new GeoError("unavailable");
    return await res.json();
  } catch (err) {
    if (err instanceof GeoError) throw err;
    throw new GeoError((err as Error).name === "AbortError" ? "timeout" : "unavailable");
  } finally {
    clearTimeout(t);
  }
}

type NominatimResult = {
  lat: string;
  lon: string;
  display_name: string;
  address?: Record<string, string>;
};

function toPlace(r: NominatimResult): Place {
  const a = r.address ?? {};
  return {
    display_name: r.display_name,
    lat: Number(r.lat),
    lng: Number(r.lon),
    area: a.suburb ?? a.neighbourhood ?? a.quarter ?? a.city_district ?? a.village ?? a.road ?? null,
    city: a.city ?? a.town ?? a.state_district ?? a.county ?? null,
  };
}

export const round = (n: number, d = 5) => Number(n.toFixed(d));

export async function reverseGeocode(lat: number, lng: number, lang: string): Promise<Place | null> {
  const key = `rev:${round(lat)}:${round(lng)}:${lang}`;
  const hit = cached<Place | null>(key);
  if (hit !== undefined) return hit;
  await nominatimSlot();
  const url = `${NOMINATIM}/reverse?format=jsonv2&addressdetails=1&zoom=18&lat=${round(lat)}&lon=${round(lng)}&accept-language=${encodeURIComponent(lang)}`;
  const json = (await getJson(url)) as NominatimResult & { error?: string };
  return remember(key, json?.error || !json?.lat ? null : toPlace(json));
}

export async function searchPlaces(q: string, lang: string): Promise<Place[]> {
  const query = q.trim().slice(0, 200);
  const key = `search:${query.toLowerCase()}:${lang}`;
  const hit = cached<Place[]>(key);
  if (hit) return hit;
  await nominatimSlot();
  const url = `${NOMINATIM}/search?format=jsonv2&addressdetails=1&limit=5&countrycodes=in&q=${encodeURIComponent(query)}&accept-language=${encodeURIComponent(lang)}`;
  const json = (await getJson(url)) as NominatimResult[];
  return remember(key, Array.isArray(json) ? json.map(toPlace) : []);
}

function haversine(aLat: number, aLng: number, bLat: number, bLng: number) {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

const KIND_KEYS = ["amenity", "public_transport", "railway", "highway", "leisure", "tourism", "historic", "shop", "building"] as const;

/** Named places mapped in OSM within `radius` metres. Only real OSM features — nothing inferred. */
export async function nearbyPlaces(lat: number, lng: number, radius = 200): Promise<NearbyPlace[]> {
  const la = round(lat, 4);
  const ln = round(lng, 4);
  const key = `near:${la}:${ln}:${radius}`;
  const hit = cached<NearbyPlace[]>(key);
  if (hit) return hit;
  // One cheap tag filter per kind (regex-on-key filters are slow on public instances).
  const around = `(around:${radius},${la},${ln})`;
  // Named nodes only: way geometry ("out center") is several times slower on busy public
  // instances, and nearby landmarks are almost always mapped as points.
  const parts = ["amenity", "public_transport", "railway", "leisure", "tourism", "historic", "shop"].map((k) => `node${around}[name][${k}];`);
  const q = `[out:json][timeout:10];(${parts.join("")}node${around}[name][highway=bus_stop];);out 40;`;
  type OverpassJson = { elements?: Array<{ lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: Record<string, string> }> };
  let json: OverpassJson | null = null;
  let lastErr: unknown = null;
  for (const endpoint of OVERPASS) {
    try {
      json = (await getJson(endpoint, { method: "POST", body: new URLSearchParams({ data: q }), headers: { "Content-Type": "application/x-www-form-urlencoded" } }, 12000)) as OverpassJson;
      break;
    } catch (err) {
      lastErr = err;
    }
  }
  if (!json) throw lastErr instanceof GeoError ? lastErr : new GeoError("unavailable");
  const seen = new Set<string>();
  const out: NearbyPlace[] = [];
  for (const el of json.elements ?? []) {
    const name = el.tags?.name?.trim();
    const p = el.center ?? (el.lat !== undefined && el.lon !== undefined ? { lat: el.lat, lon: el.lon } : null);
    if (!name || !p || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    const kindKey = KIND_KEYS.find((k) => el.tags?.[k]);
    out.push({ name, kind: kindKey ? `${kindKey}:${el.tags![kindKey]}` : "place", distance_m: haversine(lat, lng, p.lat, p.lon) });
  }
  out.sort((a, b) => a.distance_m - b.distance_m);
  return remember(key, out.slice(0, 8));
}
