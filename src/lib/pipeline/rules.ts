import {
  CLARIFICATION_TEMPLATES,
  type CategoryDefinition,
  type FactField,
  type HazardSignal,
} from "@/lib/taxonomy/categories";
import type { Clarification, Complaint, Urgency } from "@/lib/schema/complaint";
import type { Lang } from "@/lib/languages";

/* ------------------------------------------------------------------ */
/* Urgency: transparent, deterministic rules (never decided by the AI) */
/* ------------------------------------------------------------------ */

export const SIGNAL_WEIGHTS: Record<HazardSignal | "long_duration", number> = {
  electrical_hazard: 3,
  open_pit_or_manhole: 3,
  injury_reported: 3,
  accident_reported: 2,
  flooding: 2,
  traffic_obstruction: 1,
  health_risk: 1,
  water_wastage: 1,
  vulnerable_people_affected: 1,
  blocks_access: 1,
  poor_visibility_at_night: 1,
  long_duration: 1,
};

/** Signals that describe harm the citizen says has happened (as opposed to a risk or condition). */
export const REPORTED_HARM: ReadonlySet<HazardSignal> = new Set(["injury_reported", "accident_reported"]);

/**
 * Three levels, decided by transparent rules (never by the AI):
 * - high:   a serious hazard (live electricity, open pit or manhole), reported injuries or
 *           accidents, flooding — or several lesser factors together (total weight ≥ 3)
 * - medium: at least one risk factor, such as darkness, a health risk or blocked access
 * - low:    nothing beyond the inconvenience of the problem itself
 * The reasons are kept so the UI can explain the level.
 */
export function computeUrgency(signals: HazardSignal[], longDuration: boolean): Urgency {
  const reasons: Urgency["reasons"] = [...new Set(signals)];
  if (longDuration) reasons.push("long_duration");
  const weights = reasons.map((r) => SIGNAL_WEIGHTS[r]);
  const max = Math.max(0, ...weights);
  const sum = weights.reduce((a, b) => a + b, 0);
  const level: Urgency["level"] = max >= 2 || sum >= 3 ? "high" : sum >= 1 ? "medium" : "low";
  // Most important reason first, so the one-line explanation names it.
  reasons.sort((a, b) => SIGNAL_WEIGHTS[b] - SIGNAL_WEIGHTS[a]);
  return { level, reasons, basis: "rules" };
}

const HIGHWAY = /(highway|expressway|\bnh[\s-]?\d+|\bsh[\s-]?\d+|ಹೆದ್ದಾರಿ|ಹೈವೇ|హైవే|జాతీయ రహదారి|हाईवे|हाइवे|राजमार्ग|एक्सप्रेसवे)/iu;

/** Highways are often maintained by NHAI or the state PWD rather than the city corporation. */
export function mentionsHighway(...texts: Array<string | null | undefined>): boolean {
  return HIGHWAY.test(texts.filter(Boolean).join(" "));
}

const DURATION_UNIT_Q: Record<Lang, string> = {
  en: "You said “{n}”. Is that {n} days, weeks, months or years?",
  kn: "ನೀವು “{n}” ಎಂದಿರಿ. ಅದು {n} ದಿನಗಳೇ, ವಾರಗಳೇ, ತಿಂಗಳುಗಳೇ ಅಥವಾ ವರ್ಷಗಳೇ?",
  te: "మీరు “{n}” అన్నారు. అది {n} రోజులా, వారాలా, నెలలా లేక సంవత్సరాలా?",
  hi: "आपने “{n}” कहा। क्या यह {n} दिन, हफ़्ते, महीने या साल है?",
};

/** Follow-up when a duration answer is a bare number: Boloza never guesses the unit. */
export function durationUnitQuestion(n: string, lang: Lang): string {
  return DURATION_UNIT_Q[lang].replaceAll("{n}", n.trim());
}

const UNIT = {
  day: /(day|days|दिन|ದಿನ|రోజు)/i,
  week: /(week|weeks|हफ्त|हफ़्त|सप्ताह|ವಾರ|వారం|వారాల)/i,
  long: /(month|months|year|years|महीन|साल|वर्ष|ತಿಂಗಳ|ವರ್ಷ|నెల|సంవత్సర|ఏళ్ల)/i,
};

/** Duration counts as "long" for urgency when it is stated in months/years, or two or more weeks. */
export function isLongDuration(duration: string | null): boolean {
  if (!duration) return false;
  if (UNIT.long.test(duration)) return true;
  if (UNIT.week.test(duration)) {
    const n = duration.match(/\d+/);
    if (!n) return /(several|many|few|कई|ಹಲವು|చాలా)/i.test(duration);
    return Number(n[0]) >= 2;
  }
  if (UNIT.day.test(duration)) {
    const n = duration.match(/\d+/);
    return n ? Number(n[0]) >= 14 : false;
  }
  return false;
}

/* ------------------------------------------------------------------ */
/* Missing information and clarification                              */
/* ------------------------------------------------------------------ */

type Fieldish = FactField | "category";

export function hasValue(c: Complaint, field: Fieldish): boolean {
  switch (field) {
    case "category":
      return c.category !== null;
    case "location":
      return Boolean(c.location.text || c.location.area || c.location.coordinates);
    default:
      return c[field].value !== null;
  }
}

export interface MissingResult {
  missing: Fieldish[];
  next: Clarification | null;
}

/**
 * Decides what's still missing and which single question to ask next.
 * - Category first (nothing else is meaningful without it).
 * - Then every required field the citizen has not provided or skipped.
 * - Then at most one recommended field, asked once. Answering or skipping it stops further optional questions.
 */
export function findMissing(c: Complaint, category: CategoryDefinition | undefined, lang: Lang): MissingResult {
  const skipped = new Set(c.skipped_fields);
  const missing: Fieldish[] = [];
  const ask = (field: Fieldish, required: boolean): Clarification => ({
    field,
    required,
    question: CLARIFICATION_TEMPLATES[field][lang],
  });

  if (!category) {
    missing.push("category");
    return { missing, next: skipped.has("category") ? null : ask("category", true) };
  }

  let next: Clarification | null = null;
  for (const f of category.required) {
    if (!hasValue(c, f)) {
      missing.push(f);
      if (!next && !skipped.has(f)) next = ask(f, true);
    }
  }
  const optionalAlreadyAsked = category.recommended.some(
    (f) => skipped.has(f) || (f !== "location" && c[f].source === "answered"),
  );
  // A named location (e.g. "Reva University") already serves as the landmark; asking for one
  // again is noise. Ask for the next recommended detail instead.
  const namedPlace = Boolean(c.location.text) && c.location.source !== "gps";
  for (const f of category.recommended) {
    if (f === "landmark" && namedPlace) continue;
    if (!hasValue(c, f)) {
      missing.push(f);
      if (!next && !optionalAlreadyAsked && !skipped.has(f)) next = ask(f, false);
    }
  }
  return { missing, next };
}

/* ------------------------------------------------------------------ */
/* Grounding: keep extracted place names only if the citizen said them */
/* ------------------------------------------------------------------ */

const normalize = (s: string) => s.toLowerCase().normalize("NFC").replace(/[\s.,;:!?'"()\-–—।]+/g, " ").trim();

/**
 * An AI-extracted location/landmark is kept only if at least one meaningful token from it appears
 * in what the citizen actually said. Guards against the model inventing an address.
 */
export function isGrounded(value: string | null, source: string): boolean {
  if (!value) return false;
  // A place name is short. A long value, or one covering most of what the citizen said, is the
  // problem description leaking into a location field — not a location.
  const words = value.trim().split(/\s+/).length;
  if (value.length > 120 || words > 12 || (words > 5 && value.trim().length > 0.6 * source.trim().length)) return false;
  const src = normalize(source);
  const tokens = normalize(value).split(" ").filter((t) => [...t].length >= 3);
  if (tokens.length === 0) return src.includes(normalize(value));
  return tokens.some((t) => src.includes(t));
}
