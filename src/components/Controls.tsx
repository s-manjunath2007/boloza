"use client";

import { useSyncExternalStore } from "react";
import { useApp } from "./AppProvider";
import { LANGUAGES, LANGUAGE_META, isLangChoice } from "@/lib/languages";

export type ThemePref = "light" | "dark" | "system";
export const THEME_KEY = "bz_theme";

function readTheme(): ThemePref {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === "dark" || v === "system" ? v : "light";
  } catch {
    return "light";
  }
}

export function applyTheme(pref: ThemePref) {
  const root = document.documentElement;
  if (pref === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", pref);
  try {
    if (pref === "light") localStorage.removeItem(THEME_KEY); // light is the default
    else localStorage.setItem(THEME_KEY, pref);
  } catch {
    /* storage unavailable: theme still applies for this page view */
  }
}

const THEME_EVENT = "bz-theme-change";
function subscribeTheme(onChange: () => void) {
  window.addEventListener(THEME_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(THEME_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function useTheme(): [ThemePref, (p: ThemePref) => void] {
  const pref = useSyncExternalStore(subscribeTheme, readTheme, () => "light" as ThemePref);
  return [pref, (p) => { applyTheme(p); window.dispatchEvent(new Event(THEME_EVENT)); }];
}

export function LanguageSelect({ compact = false, id = "lang-select" }: { compact?: boolean; id?: string }) {
  const { choice, setChoice, t } = useApp();
  return (
    <>
      <label htmlFor={id} className={compact ? "sr-only" : "label"}>{t("lang.label")}</label>
      <select
        id={id}
        className={compact ? "select select-compact" : "select"}
        value={choice}
        onChange={(e) => isLangChoice(e.target.value) && setChoice(e.target.value)}
      >
        <option value="auto">{t("lang.auto")}</option>
        {LANGUAGES.map((l) => (
          <option key={l} value={l} lang={l}>
            {LANGUAGE_META[l].native}
          </option>
        ))}
      </select>
    </>
  );
}

export function ThemeToggle() {
  const { t } = useApp();
  const [pref, setPref] = useTheme();
  const options: ThemePref[] = ["light", "dark", "system"];
  return (
    <div className="segmented" role="group" aria-label={t("theme.label")}>
      {options.map((o) => (
        <button key={o} type="button" aria-pressed={pref === o} onClick={() => setPref(o)}>
          {t(`theme.${o}`)}
        </button>
      ))}
    </div>
  );
}

/** Compact one-button theme switch for the header: cycles light → dark → system. */
export function ThemeCycle() {
  const { t } = useApp();
  const [pref, setPref] = useTheme();
  const next: Record<ThemePref, ThemePref> = { light: "dark", dark: "system", system: "light" };
  const label = `${t("theme.label")}: ${t(`theme.${pref}`)}`;
  return (
    <button type="button" className="icon-btn" aria-label={label} title={label} onClick={() => setPref(next[pref])}>
      {pref === "light" ? <SunIcon /> : pref === "dark" ? <MoonIcon /> : <SystemIcon />}
    </button>
  );
}

const iconProps = { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
const SunIcon = () => (<svg {...iconProps}><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>);
const MoonIcon = () => (<svg {...iconProps}><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" /></svg>);
const SystemIcon = () => (<svg {...iconProps}><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /></svg>);
