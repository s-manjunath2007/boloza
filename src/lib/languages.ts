/** Languages Boloza supports end to end: UI, speech, extraction and clarification. */
export const LANGUAGES = ["kn", "te", "hi", "en"] as const;
export type Lang = (typeof LANGUAGES)[number];
export type LangChoice = Lang | "auto";

export const LANGUAGE_META: Record<Lang, { native: string; english: string; bcp47: string; htmlLang: string }> = {
  kn: { native: "ಕನ್ನಡ", english: "Kannada", bcp47: "kn-IN", htmlLang: "kn" },
  te: { native: "తెలుగు", english: "Telugu", bcp47: "te-IN", htmlLang: "te" },
  hi: { native: "हिन्दी", english: "Hindi", bcp47: "hi-IN", htmlLang: "hi" },
  en: { native: "English", english: "English", bcp47: "en-IN", htmlLang: "en" },
};

export function isLang(v: unknown): v is Lang {
  return typeof v === "string" && (LANGUAGES as readonly string[]).includes(v);
}

export function isLangChoice(v: unknown): v is LangChoice {
  return v === "auto" || isLang(v);
}

export function fromBcp47(code: string | null | undefined): Lang | null {
  if (!code) return null;
  const base = code.toLowerCase().split("-")[0];
  return isLang(base) ? base : null;
}

const SCRIPT_RANGES: Array<[Lang, number, number]> = [
  ["hi", 0x0900, 0x097f], // Devanagari
  ["te", 0x0c00, 0x0c7f], // Telugu
  ["kn", 0x0c80, 0x0cff], // Kannada
];

export interface ScriptDetection {
  language: Lang | null;
  /** Share of letters in the dominant script (0–1). */
  share: number;
  /** True when more than one script carries a meaningful share (code-mixed input). */
  mixed: boolean;
}

/**
 * Detects the dominant script of a text. This is deterministic and honest about its limits:
 * Latin text is reported as English even though it may be romanised Hindi/Kannada/Telugu —
 * the AI step can refine that, the rule-based engine cannot.
 */
export function detectScript(text: string): ScriptDetection {
  const counts: Record<Lang, number> = { kn: 0, te: 0, hi: 0, en: 0 };
  let total = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if ((cp >= 0x41 && cp <= 0x5a) || (cp >= 0x61 && cp <= 0x7a)) {
      counts.en++;
      total++;
      continue;
    }
    for (const [lang, lo, hi] of SCRIPT_RANGES) {
      if (cp >= lo && cp <= hi) {
        counts[lang]++;
        total++;
        break;
      }
    }
  }
  if (total === 0) return { language: null, share: 0, mixed: false };
  const ranked = (Object.entries(counts) as Array<[Lang, number]>).sort((a, b) => b[1] - a[1]);
  const [top, topCount] = ranked[0];
  const second = ranked[1][1];
  return { language: top, share: topCount / total, mixed: second / total >= 0.15 };
}
