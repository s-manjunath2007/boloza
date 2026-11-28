"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { translate, type MessageKey } from "@/lib/i18n/messages";
import type { Lang, LangChoice } from "@/lib/languages";
import type { PublicStatus } from "@/lib/config";

export const LANG_COOKIE = "bz_lang";

interface AppContextValue {
  /** Language for interface text. */
  lang: Lang;
  /** What the citizen picked: a language, or auto-detect. Sent to speech and extraction. */
  choice: LangChoice;
  setChoice: (c: LangChoice) => void;
  t: (key: MessageKey, vars?: Record<string, string | number>) => string;
  status: PublicStatus;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ initialChoice, status, children }: { initialChoice: LangChoice; status: PublicStatus; children: ReactNode }) {
  const [choice, setChoiceState] = useState<LangChoice>(initialChoice);
  const router = useRouter();
  const lang: Lang = choice === "auto" ? "en" : choice;

  const setChoice = useCallback(
    (c: LangChoice) => {
      setChoiceState(c);
      document.cookie = `${LANG_COOKIE}=${c}; path=/; max-age=31536000; samesite=lax`;
      document.documentElement.lang = c === "auto" ? "en" : c;
      router.refresh();
    },
    [router],
  );

  const value = useMemo<AppContextValue>(
    () => ({ lang, choice, setChoice, status, t: (key, vars) => translate(lang, key, vars) }),
    [lang, choice, setChoice, status],
  );
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used inside AppProvider");
  return ctx;
}
