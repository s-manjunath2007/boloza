import { CATEGORIES, HAZARD_SIGNALS, type HazardSignal } from "@/lib/taxonomy/categories";
import { SIGNAL_KEYWORDS } from "@/lib/taxonomy/signals";
import { detectScript } from "@/lib/languages";
import type { Classification, ClassifyInput, ExtractInput, Extraction, ExtractionProvider } from "./types";

/**
 * Rule-based engine used in demo mode (no AI key) or when the citizen explicitly chooses it after
 * an AI failure. It is labelled as rule-based everywhere in the UI. It:
 *  - matches taxonomy keywords across all four languages,
 *  - spots hazard cues,
 *  - pulls a stated duration and "near …" landmark with simple patterns,
 *  - keeps the citizen's own words as the description (it does not rewrite or translate).
 * It never extracts an address it can't see literally; missing details are asked for.
 */

const lower = (s: string) => s.toLowerCase().normalize("NFC");

function matchesKeyword(text: string, kw: string): boolean {
  const k = lower(kw);
  // Latin keywords need word boundaries so "road" doesn't match "broad"; Indic scripts use substring match
  // because suffixes attach directly to the word (ರಸ್ತೆಯಲ್ಲಿ, गड्ढों).
  if (/^[a-z ]+$/.test(k)) return new RegExp(`(^|[^a-z])${k.replace(/ /g, "\\s+")}`).test(text);
  return text.includes(k);
}

export function scoreCategories(text: string): Array<{ id: string; score: number }> {
  // Landmark phrases ("near the bus stop") describe where, not what — don't let them pick the category.
  const landmark = extractLandmark(text);
  const t = lower(landmark ? text.replace(landmark, " ") : text);
  return CATEGORIES.map((c) => {
    let score = 0;
    for (const list of Object.values(c.keywords)) {
      for (const kw of list ?? []) if (matchesKeyword(t, kw)) score += [...kw].length;
    }
    return { id: c.id, score };
  }).sort((a, b) => b.score - a.score);
}

export function detectSignals(text: string): HazardSignal[] {
  const t = lower(text);
  return HAZARD_SIGNALS.filter((s) => Object.values(SIGNAL_KEYWORDS[s]).some((list) => list?.some((kw) => matchesKeyword(t, kw))));
}

const NUMBER = "(\\d+|one|two|three|four|five|six|seven|eight|nine|ten|a|an|several|few|many|एक|कई|दो|तीन|चार|ಒಂದು|ಎರಡು|ಮೂರು|ನಾಲ್ಕು|ಹಲವು|ఒక|రెండు|మూడు|నాలుగు|చాలా)";
const UNITS =
  "(days?|weeks?|months?|years?|दिन|हफ्ते|हफ़्ते|हफ्तों|सप्ताह|महीने|महीनों|महीना|साल|ದಿನ|ವಾರ|ತಿಂಗಳ|ವರ್ಷ|రోజు|రోజుల|వారా|వారం|నెల|సంవత్సర)";
const DURATION_RE = new RegExp(`(?<![\\p{L}\\p{M}\\d])${NUMBER}\\s*${UNITS}[^\\s,.;!?।]*`, "iu");

export function extractDuration(text: string): string | null {
  const m = text.match(DURATION_RE);
  if (m) return m[0].trim();
  const since = text.match(/\bsince\s+(last\s+\w+|yesterday|\w+day|\d{1,2}\s+\w+)/i);
  return since ? since[0].trim() : null;
}

export function extractLandmark(text: string): string | null {
  const en = text.match(/\b(?:near|opposite|next to|beside)\s+((?:the\s+)?[^,.;!?\n]{3,60})/i);
  if (en) return en[0].trim();
  // Indic postpositions: take up to two words before "near".
  const indic = text.match(/((?:[^\s,.;!?।]+\s+){0,1}[^\s,.;!?।]+)\s+(के पास|के सामने|ಹತ್ತಿರ|ಎದುರು|దగ్గర|ఎదురుగా)/u);
  return indic ? indic[0].trim() : null;
}

export class RuleBasedExtractionProvider implements ExtractionProvider {
  readonly name = "Rule-based";
  readonly engine = "rules" as const;

  async classify(input: ClassifyInput): Promise<Classification> {
    const [best, second] = scoreCategories(input.text);
    const script = detectScript(input.text);
    if (!best || best.score === 0) {
      return { is_civic_issue: true, category: "unknown", subcategory: null, detected_language: script.language, confidence: "low" };
    }
    const confidence = best.score >= 8 && best.score >= (second?.score ?? 0) * 1.5 ? "high" : best.score >= 4 ? "medium" : "low";
    return { is_civic_issue: true, category: best.id, subcategory: null, detected_language: script.language, confidence };
  }

  async extract(input: ExtractInput): Promise<Extraction> {
    const text = input.text.trim();
    return {
      title: input.category.label[input.outputLanguage],
      description: text,
      translated_text: null,
      location_text: null,
      area: null,
      city: null,
      landmark: extractLandmark(text),
      duration: extractDuration(text),
      observed_date: null,
      frequency: null,
      reported_impact: null,
      requested_action: null,
      potential_risk: null,
      hazard_signals: detectSignals(text),
    };
  }
}
