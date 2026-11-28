"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { useApp } from "@/components/AppProvider";
import type { ComplaintLocation, FactSource } from "@/lib/schema/complaint";

// Leaflet is split into its own chunk and loaded after the page renders (no server rendering),
// so the form appears immediately and the map follows a moment later.
const MapPicker = dynamic(() => import("./MapPicker").then((m) => m.MapPicker), {
  ssr: false,
  // Same shape as the picker (search row + map), so nothing shifts when it arrives.
  loading: () => (
    <div className="map-picker" aria-hidden>
      <div className="input map-loading" />
      <div className="map-canvas map-loading" />
    </div>
  ),
});

/** GPS state. Errors appear only after the citizen pressed "Use my location". */
type GeoState = "idle" | "locating" | "denied" | "unsupported" | "failed";

export interface LocationValue {
  coords: ComplaintLocation["coordinates"];
  coordsSource: "gps" | "map" | null;
  text: string;
  textSource: FactSource | null;
  area: string | null;
  city: string | null;
  landmark: string | null;
}

export const emptyLocation = (): LocationValue => ({ coords: null, coordsSource: null, text: "", textSource: null, area: null, city: null, landmark: null });

/**
 * Optional location: device GPS (only after the button is pressed), a point chosen on the
 * OpenStreetMap picker, or typed text. Each value remembers where it came from.
 */
export function LocationAttach({ value, onChange }: { value: LocationValue; onChange: (v: LocationValue) => void }) {
  const { t } = useApp();
  const [geo, setGeo] = useState<GeoState>("idle");
  const [mapOpen, setMapOpen] = useState(true);
  const set = (patch: Partial<LocationValue>) => onChange({ ...value, ...patch });

  const locate = () => {
    if (!("geolocation" in navigator)) return setGeo("unsupported");
    setGeo("locating");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        set({
          coords: { lat: Number(pos.coords.latitude.toFixed(6)), lng: Number(pos.coords.longitude.toFixed(6)), accuracy_m: pos.coords.accuracy ? Math.round(pos.coords.accuracy) : null },
          coordsSource: "gps",
        });
        setGeo("idle");
      },
      // Only an explicit refusal counts as "denied"; timeouts and missing fixes are "failed".
      (err) => setGeo(err.code === err.PERMISSION_DENIED ? "denied" : "failed"),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
    );
  };

  const clear = () => onChange({ ...emptyLocation(), text: value.textSource === "edited" ? value.text : "", textSource: value.textSource === "edited" ? "edited" : null });

  return (
    <div className="attach-block attach-location">
      <div className="attach-head">
        <div>
          <h3>{t("loc.title")}</h3>
          <p className="meta">{t("optional")}</p>
        </div>
        <div className="row" style={{ gap: 6 }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={locate} disabled={geo === "locating"}>
            {geo === "locating" ? t("loc.locating") : t("loc.useGps")}
          </button>
          <button type="button" className="btn btn-secondary btn-sm" aria-expanded={mapOpen} aria-controls="loc-map" onClick={() => setMapOpen((o) => !o)}>
            {mapOpen ? t("map.close") : t("map.show")}
          </button>
        </div>
      </div>

      {(geo === "denied" || geo === "unsupported" || geo === "failed") && (
        <p className="field-error" role="alert">{t(geo === "denied" ? "loc.denied" : geo === "unsupported" ? "loc.unavailable" : "loc.failed")}</p>
      )}

      <MapPicker
          visible={mapOpen}
          collapseId="loc-map"
          value={value.coords ? { lat: value.coords.lat, lng: value.coords.lng } : null}
          landmark={value.landmark}
          onPick={(p) => {
            setGeo("idle");
            set({ coords: { lat: p.lat, lng: p.lng, accuracy_m: null }, coordsSource: "map" });
          }}
          onAddress={(place) => {
            // Only fill the address when the citizen hasn't typed their own.
            if (value.textSource === "edited" && value.text.trim()) return set({ area: place?.area ?? null, city: place?.city ?? null });
            onChange({ ...value, text: place?.display_name ?? "", textSource: place ? "map" : null, area: place?.area ?? null, city: place?.city ?? null });
          }}
          onLandmark={(name) => set({ landmark: name })}
        />

      {value.coords && (
        <div className="loc-chip">
          <div style={{ flex: 1 }}>
            <div className="row" style={{ gap: 8 }}>
              <span className="tag">{t(value.coordsSource === "map" ? "source.map" : "source.gps")}</span>
              <span className="small" style={{ fontVariantNumeric: "tabular-nums" }}>
                {value.coords.lat.toFixed(5)}, {value.coords.lng.toFixed(5)}
                {value.coords.accuracy_m !== null && <span className="subtle"> · {t("loc.accuracy", { m: value.coords.accuracy_m })}</span>}
              </span>
            </div>
            {value.landmark && (
              <p className="meta" style={{ marginTop: 4 }}>{t("map.landmark")}: {value.landmark}</p>
            )}
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={clear}>{t("loc.remove")}</button>
        </div>
      )}

      <div style={{ marginTop: 12 }}>
        <label className="label" htmlFor="loc-manual" style={{ fontWeight: 400, color: "var(--text-2)" }}>{t("loc.manual")}</label>
        <input
          id="loc-manual"
          className="input"
          value={value.text}
          maxLength={300}
          onChange={(e) => set({ text: e.target.value, textSource: e.target.value.trim() ? "edited" : null })}
          placeholder={t("loc.manualPlaceholder")}
          autoComplete="off"
        />
        <p className="help">{t("loc.gpsExplain")}</p>
      </div>
    </div>
  );
}
