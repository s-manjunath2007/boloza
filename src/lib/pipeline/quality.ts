import { detectScript, type Lang } from "@/lib/languages";
import type { Extraction } from "@/lib/providers/extraction/types";

/**
 * Quality and honesty checks for AI-generated complaint text.
 *
 * The JSON schema only guarantees the *shape* of the model's answer. These checks catch answers
 * that are well-formed but wrong: invented numbers, copied or repetitive text, the wrong
 * language, slang, or claims that something was verified. A failing answer is sent back to the
 * model once with the reasons; if it fails again the pipeline reports an error instead of
 * silently showing it.
 */

/* ------------------------------- helpers -------------------------------- */

const INDIC_DIGITS: Array<[number, number]> = [
  [0x0966, 0x096f], // Devanagari
  [0x0c66, 0x0c6f], // Telugu
  [0x0ce6, 0x0cef], // Kannada
];

/** Converts Devanagari, Telugu and Kannada digits to ASCII so numbers compare across scripts. */
export function asciiDigits(s: string): string {
  return s.replace(/[०-९౦-౯೦-೯]/g, (ch) => {
    const cp = ch.codePointAt(0)!;
    const range = INDIC_DIGITS.find(([lo, hi]) => cp >= lo && cp <= hi)!;
    return String(cp - range[0]);
  });
}

/** Number words a citizen may say instead of digits (the model often writes them as digits). */
const NUMBER_WORDS: Record<string, string[]> = {
  "1": ["one", "a", "an", "single", "एक", "ಒಂದು", "ಒಂದೇ", "ఒక", "ఒకటి"],
  "2": ["two", "couple", "दो", "ಎರಡು", "రెండు"],
  "3": ["three", "तीन", "ಮೂರು", "మూడు"],
  "4": ["four", "चार", "ನಾಲ್ಕು", "ನಾಲ್ಕನೇ", "నాలుగు"],
  "5": ["five", "पांच", "पाँच", "ಐದು", "ఐదు"],
  "6": ["six", "छह", "छः", "ಆರು", "ఆరు"],
  "7": ["seven", "सात", "ಏಳು", "ఏడు"],
  "8": ["eight", "आठ", "ಎಂಟು", "ఎనిమిది"],
  "9": ["nine", "नौ", "ಒಂಬತ್ತು", "తొమ్మిది"],
  "10": ["ten", "दस", "ಹತ್ತು", "పది"],
  "15": ["fifteen", "पंद्रह", "ಹದಿನೈದು", "పదిహేను"],
  "20": ["twenty", "बीस", "ಇಪ್ಪತ್ತು", "ఇరవై"],
  "100": ["hundred", "सौ", "ನೂರು", "వంద"],
};

const numbersIn = (s: string): string[] => asciiDigits(s).match(/\d+/g) ?? [];

/**
 * Numbers in generated text that the citizen never said (as digits or as a number word).
 * Ordinals in place names ("4th Block", "100 Feet Road") count as said when the digits appear.
 */
export function inventedNumbers(generated: string, source: string): string[] {
  const src = asciiDigits(source).toLowerCase();
  const srcNumbers = new Set(numbersIn(src));
  return [...new Set(numbersIn(generated))].filter(
    (n) => !srcNumbers.has(n) && !(NUMBER_WORDS[n] ?? []).some((w) => new RegExp(`(^|[^\\p{L}])${w}`, "u").test(src)),
  );
}

const sentenceKey = (s: string) => s.toLowerCase().normalize("NFC").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Splits text into sentences (Latin and Indic full stops). */
export function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?।॥])\s+/u)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Removes sentences that repeat an earlier one word-for-word. */
export function dedupeSentences(text: string): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of sentences(text)) {
    const k = sentenceKey(s);
    if (k && !seen.has(k)) {
      seen.add(k);
      out.push(s);
    }
  }
  return out.join(" ");
}

const tokens = (s: string) => new Set(sentenceKey(s).split(" ").filter((t) => [...t].length >= 2));

/** Word-set similarity (0–1). */
export function similarity(a: string, b: string): number {
  const A = tokens(a);
  const B = tokens(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  return inter / (A.size + B.size - inter);
}

/** Share of letters in the expected script (for en: Latin letters). */
function scriptShare(text: string, lang: Lang): number {
  const d = detectScript(text);
  if (d.language === lang) return d.share;
  // detectScript reports only the dominant script; a non-dominant share is at most 1 − dominant.
  return d.language === null ? 0 : Math.max(0, 1 - d.share);
}

/* ------------------------------- durations ------------------------------ */

const DURATION_UNIT =
  /(minute|hour|day|week|month|year|night|fortnight|since|yesterday|today|ago|morning|evening|मिनट|घंटे|दिन|हफ्त|हफ़्त|सप्ताह|महीन|साल|वर्ष|कल|से|ನಿಮಿಷ|ಗಂಟೆ|ದಿನ|ವಾರ|ತಿಂಗಳ|ವರ್ಷ|ನಿನ್ನೆ|ಇಂದ|ರಿಂದ|నిమిష|గంట|రోజు|రోజుల|వారం|వారాల|నెల|సంవత్సర|నిన్న|నుండి|నుంచి)/iu;

/**
 * A duration is usable only with a unit or a reference point ("6 days", "since Monday",
 * "ಎರಡು ವಾರಗಳಿಂದ"). A bare number ("6") is ambiguous: Boloza asks instead of guessing a unit.
 */
export function hasDurationUnit(value: string | null | undefined): boolean {
  if (!value || !value.trim()) return false;
  return DURATION_UNIT.test(value);
}

export function isBareNumber(value: string | null | undefined): boolean {
  return Boolean(value && /^\s*[\d०-९౦-౯೦-೯]+\s*$/u.test(value));
}

/* ------------------------------ validation ------------------------------ */

const SLANG = /(^|[^\p{L}])(bro|bruh|dude|yaar|machi|maga|guru|anna|bhai|sir ji|ಮಗ|ಮಚ್ಚಾ|భాయ్|भाई|यार)(?=$|[^\p{L}])/iu;
/** English intensity/timing words the model tends to add; allowed only if the citizen used them. */
const UNSTATED_DETAIL = /\b(has been observed|have been observed|was observed|recently|for a long time|for weeks|for months|for days|daily|every day|frequently|completely|entirely|totally|all of the|severely)\b/gi;

const VERIFIED_CLAIM =
  /\b(verified|confirmed by|has been confirmed|officially confirmed|inspected by|officials (have )?(confirmed|stated|said)|records show|according to (official|police) records)\b/i;

export interface QualityInput {
  /** The citizen's own words (plus any clarification answers). */
  source: string;
  outputLanguage: Lang;
}

/**
 * Returns the reasons a generated complaint should be rejected (empty when it is acceptable).
 * The reasons are written for the model, which gets them back on its second attempt.
 */
export function validateExtraction(ext: Extraction, { source, outputLanguage }: QualityInput): string[] {
  const issues: string[] = [];
  const srcLower = source.toLowerCase();
  const generated = [ext.title, ext.description, ext.requested_action ?? "", ext.potential_risk ?? "", ext.translated_text ?? ""].join(" \n ");

  const invented = inventedNumbers(generated, source);
  if (invented.length) issues.push(`It contains numbers the citizen never said (${invented.join(", ")}). Do not add counts, dates, durations or quantities.`);

  // Boloza writes only in Latin, Kannada, Telugu or Devanagari script; anything else is model noise.
  const foreign = generated.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Cyrillic}\p{Script=Arabic}\p{Script=Thai}\p{Script=Tamil}\p{Script=Malayalam}\p{Script=Bengali}]/u);
  if (foreign && !source.includes(foreign[0])) issues.push(`It contains characters from an unrelated script ("${foreign[0]}"). Use only the complaint language and the citizen's own names.`);

  const desc = sentences(ext.description).map(sentenceKey);
  if (new Set(desc).size !== desc.length) issues.push("The description repeats a sentence. Each sentence must add new information.");
  // "The complainant reports that … The complainant reports that …" reads as a form, not a complaint.
  const openings = desc.map((s) => s.split(" ").slice(0, 3).join(" ")).filter((o) => o.split(" ").length === 3);
  if (new Set(openings).size !== openings.length) issues.push("Several sentences start with the same words. Vary the sentences; attribute the report once.");

  const titleWords = ext.title.trim().split(/\s+/).length;
  if (titleWords > 16) issues.push("The title is too long; use at most 12 words.");
  if (sentenceKey(ext.title) === sentenceKey(ext.description)) issues.push("The title must be a short headline, not the description.");

  // Rewritten, not copied: a near-identical description is the citizen's text, not a complaint.
  const sameLanguage = detectScript(source).language === outputLanguage;
  if (sameLanguage && similarity(ext.description, source) >= 0.85 && sentences(ext.description).length <= sentences(source).length) {
    issues.push("The description copies the citizen's words. Rewrite it as a clear, formal complaint.");
  }

  const expected = outputLanguage;
  // Names (roads, institutions) may stay in their original script, so a minority share is fine.
  if (scriptShare(ext.description, expected) < 0.5) issues.push(`The description must be written in ${expected === "en" ? "English" : `the ${expected} language and script`}.`);
  if (ext.translated_text && scriptShare(ext.translated_text, "en") < 0.6) issues.push("translated_text must be in English.");
  for (const [name, value] of [["requested_action", ext.requested_action], ["reported_impact", ext.reported_impact], ["potential_risk", ext.potential_risk]] as const) {
    if (value && scriptShare(value, expected) < 0.5) issues.push(`${name} must be written in ${expected === "en" ? "English" : `the ${expected} language and script`}, like the description.`);
  }
  if (/\b(no (specific |further |additional |other )?(location|details|information)\b[^.]*\b(provided|given|mentioned|specified|available)|not (provided|specified|mentioned) by the (citizen|complainant))\b/i.test(`${ext.description} ${ext.translated_text ?? ""}`)) {
    issues.push("Do not mention what the citizen did not provide; leave it out.");
  }
  if (/\b(the (issue|problem|matter) (has been|was) (noted|reported|raised|observed) by|the complaint (concerns|is about|relates to)|this (issue|problem) (affects|impacts) the area)\b/i.test(`${ext.description} ${ext.translated_text ?? ""}`)) {
    issues.push("The description contains a filler sentence that adds no fact. Remove it; a short description is fine.");
  }
  // Specific problem states ("blocked", "overflowing") the citizen never described are invented detail.
  const states = [...new Set([...`${ext.title} ${ext.description} ${ext.requested_action ?? ""} ${ext.translated_text ?? ""}`.matchAll(/\b(block(ed|age)?|clogged|choked|overflow(ing|ed)?|broken|leak(ing|age)?|burst|flooded|damaged|collapsed|sparking|hanging|exposed|uncovered|missing)\b/gi)].map((m) => m[0].toLowerCase()))]
    .filter((w) => !srcLower.includes(w.slice(0, 5)));
  if (states.length) issues.push(`It describes the problem as ${states.join(", ")}, which the citizen did not say. Use only the condition the citizen described.`);

  // People or effects the citizen never mentioned are an inference: they belong in potential_risk.
  const people = [...new Set([...`${ext.description} ${ext.translated_text ?? ""}`.matchAll(/\b(pedestrians?|motorists?|commuters?|residents?|drivers?|riders?|vehicles?|students?|children|elderly|passengers?|public)\b/gi)].map((m) => m[0].toLowerCase()))].filter((w) => !srcLower.includes(w.replace(/s$/, "")));
  if (people.length) issues.push(`The description mentions ${people.join(", ")}, which the citizen did not. Keep the description to what was reported; put possible effects in potential_risk.`);
  // The risk assessment has its own field; in the description it would read as a reported fact.
  if (expected === "en" && sentences(ext.description).some((s) => /\b(may|might|could)\b/i.test(s))) {
    issues.push("The description speculates about risk (may/might/could). Keep it to what the citizen reported; put the risk in potential_risk.");
  }

  for (const [name, value] of [["title", ext.title], ["description", ext.description], ["requested_action", ext.requested_action]] as const) {
    if (value && SLANG.test(value) && !/(^|\s)anna\s+(nagar|salai)/i.test(value)) issues.push(`The ${name} contains informal words (e.g. "bro"); use a neutral, respectful tone.`);
  }
  const added = [...new Set([...`${ext.title} ${ext.description} ${ext.translated_text ?? ""}`.matchAll(UNSTATED_DETAIL)].map((m) => m[0].toLowerCase()))].filter((w) => !srcLower.includes(w));
  if (added.length) issues.push(`It adds details the citizen did not state (${added.join(", ")}). Remove them.`);
  if (ext.reported_impact && similarity(ext.reported_impact, ext.title) >= 0.6) issues.push("reported_impact restates the problem; it must describe an effect on people the citizen reported, or be null.");
  if (VERIFIED_CLAIM.test(generated) && !VERIFIED_CLAIM.test(source)) {
    issues.push("It claims something was verified, inspected or confirmed. Only report what the citizen said, as their report.");
  }
  return issues;
}

/**
 * Deterministic clean-up applied to every accepted answer: repeated sentences removed, ambiguous
 * durations dropped (Boloza asks for them), empty strings normalised to null.
 */
export function cleanExtraction(ext: Extraction): Extraction {
  const tidy = (v: string | null) => (v && v.trim() ? dedupeSentences(v.trim()) : null);
  return {
    ...ext,
    title: ext.title.trim().replace(/[.।]+$/u, ""),
    description: dedupeSentences(ext.description.trim()),
    translated_text: tidy(ext.translated_text),
    requested_action: tidy(ext.requested_action),
    potential_risk: tidy(ext.potential_risk),
    duration: hasDurationUnit(ext.duration) ? ext.duration : null,
  };
}
