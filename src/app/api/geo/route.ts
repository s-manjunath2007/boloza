import { NextResponse } from "next/server";
import { apiError } from "@/lib/api";
import { GeoError, nearbyPlaces, reverseGeocode, searchPlaces } from "@/lib/geo/osm";
import { rateLimit, clientIp } from "@/lib/ratelimit";
import { isLang } from "@/lib/languages";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 45; // up to three Overpass instances at 12 s each

const coord = (v: string | null, max: number) => {
  const n = Number(v);
  return v !== null && Number.isFinite(n) && Math.abs(n) <= max ? n : null;
};

/**
 * GET /api/geo?op=reverse&lat=..&lng=..   → address for a point the citizen chose
 * GET /api/geo?op=search&q=..             → explicit address search (submitted, not autocomplete)
 * GET /api/geo?op=nearby&lat=..&lng=..    → named mapped places nearby (Overpass)
 * Nothing is stored; coordinates are only forwarded to the OSM service to answer the request.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const op = url.searchParams.get("op");
  const langParam = url.searchParams.get("lang");
  const lang = isLang(langParam) ? langParam : "en";

  const rl = rateLimit(`geo:${op}:${clientIp(req)}`, op === "search" ? 10 : 30);
  if (!rl.ok) return apiError(429, "rate_limited", "Too many map requests. Please wait a moment.", { "Retry-After": String(rl.retryAfterSec) });

  try {
    if (op === "search") {
      const q = url.searchParams.get("q")?.trim() ?? "";
      if (q.length < 3 || q.length > 200) return apiError(400, "invalid_query", "Type at least 3 characters.");
      return NextResponse.json({ results: await searchPlaces(q, lang) }, { headers: { "Cache-Control": "private, max-age=3600" } });
    }
    const lat = coord(url.searchParams.get("lat"), 90);
    const lng = coord(url.searchParams.get("lng"), 180);
    if (lat === null || lng === null) return apiError(400, "invalid_coordinates", "Invalid coordinates.");
    if (op === "reverse") {
      return NextResponse.json({ place: await reverseGeocode(lat, lng, lang) }, { headers: { "Cache-Control": "private, max-age=3600" } });
    }
    if (op === "nearby") {
      return NextResponse.json({ places: await nearbyPlaces(lat, lng) }, { headers: { "Cache-Control": "private, max-age=3600" } });
    }
    return apiError(400, "invalid_op", "Unknown operation.");
  } catch (err) {
    const code = err instanceof GeoError ? err.code : "unavailable";
    console.error(`[geo] ${op} failed: ${code}`);
    return apiError(code === "timeout" ? 504 : 502, `geo_${code}`, "The map service is unavailable right now. You can type the location instead.");
  }
}
