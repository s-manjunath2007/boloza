"use client";

import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useApp } from "@/components/AppProvider";

export interface MapPoint { lat: number; lng: number }
interface Place { display_name: string; lat: number; lng: number; area: string | null; city: string | null }
interface Nearby { name: string; kind: string; distance_m: number }

// Whole of India; fitted to the container so phones and desktops both see the full country.
const INDIA_BOUNDS: L.LatLngBoundsExpression = [[6.5, 68.0], [35.7, 97.4]];
const TILE_URL = process.env.NEXT_PUBLIC_MAP_TILE_URL || "https://tile.openstreetmap.org/{z}/{x}/{y}.png";

const pin = L.divIcon({ className: "map-pin", html: "<span></span>", iconSize: [28, 28], iconAnchor: [14, 28] });

/**
 * OpenStreetMap location picker. The citizen taps or drags the pin; Boloza then looks up the
 * address (Nominatim) and named places nearby (Overpass) through its own server, which applies
 * the OSM usage policies. Lookups run only when the chosen point changes.
 *
 * The component stays mounted while the map is hidden (`visible=false`), so there is exactly one
 * Leaflet instance and the marker, view and search state survive hide/show.
 */
export function MapPicker({
  value,
  onPick,
  onAddress,
  onLandmark,
  landmark,
  visible,
  collapseId,
}: {
  visible: boolean;
  collapseId: string;
  value: MapPoint | null;
  onPick: (p: MapPoint) => void;
  onAddress: (place: Place | null) => void;
  onLandmark: (name: string | null) => void;
  landmark: string | null;
}) {
  const { t, lang } = useApp();
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const marker = useRef<L.Marker | null>(null);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Place[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);
  // Lookup results are keyed by the point they belong to; "loading" is simply "no result for the
  // current point yet", so nothing has to be reset synchronously when the point changes.
  const key = value ? `${value.lat},${value.lng}` : null;
  const [address, setAddress] = useState<{ key: string; state: "done" | "none" | "error"; text?: string } | null>(null);
  const [nearby, setNearby] = useState<{ key: string; state: "done" | "error"; places: Nearby[] } | null>(null);
  const [tilesFailed, setTilesFailed] = useState(false);
  const addressState = !key ? null : address?.key === key ? address.state : "loading";
  const nearbyState = !key ? null : nearby?.key === key ? nearby.state : "loading";
  const nearbyPlaces = nearby?.key === key ? nearby.places : [];

  // Keep the latest callbacks available to Leaflet's event handlers.
  const cb = useRef({ onPick, onAddress });
  useEffect(() => {
    cb.current = { onPick, onAddress };
  });

  const place = (p: MapPoint, zoom?: number) => {
    const m = map.current;
    if (!m) return;
    if (!marker.current) {
      marker.current = L.marker([p.lat, p.lng], { icon: pin, draggable: true, keyboard: true, title: t("loc.title") }).addTo(m);
      marker.current.on("dragend", () => {
        const ll = marker.current!.getLatLng();
        cb.current.onPick({ lat: Number(ll.lat.toFixed(6)), lng: Number(ll.lng.toFixed(6)) });
      });
    } else marker.current.setLatLng([p.lat, p.lng]);
    if (zoom) m.setView([p.lat, p.lng], zoom);
  };

  // Create the map once.
  useEffect(() => {
    if (!el.current || map.current) return;
    // Quarter-step zoom lets the India-wide view fill the frame at any width; buttons still step by 1.
    const m = L.map(el.current, { zoomControl: true, attributionControl: true, zoomSnap: 0.25, zoomDelta: 1 });
    if (value) m.setView([value.lat, value.lng], 17);
    else m.fitBounds(INDIA_BOUNDS);
    const tiles = L.tileLayer(TILE_URL, {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
    }).addTo(m);
    let errors = 0;
    tiles.on("tileerror", () => { if (++errors > 6) setTilesFailed(true); });
    tiles.on("tileload", () => { errors = 0; setTilesFailed(false); });
    m.on("click", (e: L.LeafletMouseEvent) => {
      if (m.getZoom() < 15) m.setView(e.latlng, 17);
      cb.current.onPick({ lat: Number(e.latlng.lat.toFixed(6)), lng: Number(e.latlng.lng.toFixed(6)) });
    });
    map.current = m;
    // Leaflet measures its container once; re-measure whenever the container's size changes
    // (layout settling, window resize, expand/collapse) so tiles never render grey.
    const ro = new ResizeObserver(() => m.invalidateSize({ pan: false }));
    ro.observe(el.current);
    return () => {
      ro.disconnect();
      m.remove();
      map.current = null;
      marker.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Whenever the chosen point changes (tap, drag, search, GPS): move the pin and look it up.
  useEffect(() => {
    if (!value || !key) {
      // Location removed: take the pin off the map too.
      marker.current?.remove();
      marker.current = null;
      return;
    }
    const cur = marker.current?.getLatLng();
    const same = cur && Math.abs(cur.lat - value.lat) < 1e-6 && Math.abs(cur.lng - value.lng) < 1e-6;
    if (!same) place(value, map.current && map.current.getZoom() < 15 ? 17 : undefined);

    let cancelled = false;
    const qs = `lat=${value.lat}&lng=${value.lng}&lang=${lang}`;
    fetch(`/api/geo?op=reverse&${qs}`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((j) => {
        if (cancelled) return;
        setAddress(j.place ? { key, state: "done", text: j.place.display_name } : { key, state: "none" });
        cb.current.onAddress(j.place ?? null);
      })
      .catch(() => !cancelled && setAddress({ key, state: "error" }));
    fetch(`/api/geo?op=nearby&${qs}`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((j) => !cancelled && setNearby({ key, state: "done", places: j.places ?? [] }))
      .catch(() => !cancelled && setNearby({ key, state: "error", places: [] }));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, lang]);

  // When the map is shown again, re-measure after the expand transition and bring the pin into view.
  useEffect(() => {
    const m = map.current;
    if (!visible || !m) return;
    const settle = () => {
      m.invalidateSize({ pan: false });
      if (marker.current) m.panTo(marker.current.getLatLng(), { animate: false });
    };
    const raf = requestAnimationFrame(settle);
    const id = window.setTimeout(settle, 260);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(id);
    };
  }, [visible]);

  // Not a <form>: the picker lives inside the report form, and forms can't be nested.
  const search = async () => {
    if (q.trim().length < 3 || searching) return;
    setSearching(true);
    setSearchFailed(false);
    try {
      const r = await fetch(`/api/geo?op=search&q=${encodeURIComponent(q.trim())}&lang=${lang}`);
      const j = r.ok ? await r.json() : { results: [] };
      setResults(r.ok ? j.results : null);
      setSearchFailed(!r.ok);
    } catch {
      setResults(null);
      setSearchFailed(true);
    } finally {
      setSearching(false);
    }
  };

  const choose = (p: Place) => {
    setResults(null);
    const pt = { lat: Number(p.lat.toFixed(6)), lng: Number(p.lng.toFixed(6)) };
    place(pt, 17);
    onPick(pt);
  };

  return (
    <div className="map-picker">
      <div className="row map-search" role="search">
        <label className="sr-only" htmlFor="map-q">{t("map.searchPlaceholder")}</label>
        <input
          id="map-q"
          className="input"
          value={q}
          maxLength={200}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void search(); } }}
          placeholder={t("map.searchPlaceholder")}
          autoComplete="off"
          enterKeyHint="search"
        />
        <button type="button" className="btn btn-secondary" onClick={() => void search()} disabled={searching || q.trim().length < 3}>{searching ? t("map.searching") : t("map.searchBtn")}</button>
      </div>
      {results && (
        <ul className="map-results" aria-live="polite">
          {results.length === 0 ? (
            <li className="meta">{t("map.noResults")}</li>
          ) : (
            results.map((r, i) => (
              <li key={i}><button type="button" onClick={() => choose(r)}>{r.display_name}</button></li>
            ))
          )}
        </ul>
      )}
      <div id={collapseId} className="map-collapse" data-open={visible} aria-hidden={!visible} inert={!visible}>
        <div className="map-collapse-inner">
          <div ref={el} className="map-canvas" role="application" aria-label={t("map.hint")} />
          <p className="help">{t("map.hint")}</p>
        </div>
      </div>
      {(tilesFailed || searchFailed) && <p className="field-error" role="alert">{t("map.unavailable")}</p>}

      {value && (
        <div className="map-info" aria-live="polite">
          <div>
            <span className="label">{t("map.address")}</span>
            <p className="small">
              {addressState === "loading" && <span className="subtle">{t("map.addressLoading")}</span>}
              {addressState === "done" && address?.text}
              {addressState === "none" && <span className="subtle">{t("map.addressNone")}</span>}
              {addressState === "error" && <span className="field-error">{t("map.unavailable")}</span>}
            </p>
          </div>
          <div>
            <span className="label">{t("map.nearby")}</span>
            {nearbyState === "loading" && <p className="small subtle">{t("map.nearbyLoading")}</p>}
            {nearbyState === "error" && <p className="small subtle">{t("map.nearbyError")}</p>}
            {nearbyState === "done" && nearbyPlaces.length === 0 && <p className="small subtle">{t("map.nearbyNone")}</p>}
            {nearbyPlaces.length > 0 && (
              <div className="chip-row" role="group" aria-label={t("map.nearby")}>
                {nearbyPlaces.map((p) => (
                  <button key={p.name} type="button" className="chip" aria-pressed={landmark === p.name} onClick={() => onLandmark(landmark === p.name ? null : p.name)}>
                    {p.name} <span className="subtle">· {p.distance_m} m</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
