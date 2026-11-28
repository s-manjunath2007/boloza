import { randomUUID } from "node:crypto";
import { getCategory, type HazardSignal } from "@/lib/taxonomy/categories";
import { detectScript, type Lang } from "@/lib/languages";
import { findCity, lookupDepartment } from "@/lib/departments/directory";
import {
  ComplaintSchema,
  emptyFact,
  type ClarifyRequest,
  type Complaint,
  type ProcessRequest,
} from "@/lib/schema/complaint";
import type { ExtractInput, Extraction, ExtractionProvider } from "@/lib/providers/extraction/types";
import { ProviderError } from "@/lib/providers/http";
import { computeUrgency, durationUnitQuestion, findMissing, isGrounded, isLongDuration, mentionsHighway } from "./rules";
import { cleanExtraction, isBareNumber, validateExtraction } from "./quality";

/**
 * The complaint pipeline. Each stage event is emitted only when that step has actually started or
 * finished, so the UI's progress reflects real work — nothing is animated ahead of the server.
 */
export { STAGES } from "./stages";
export type { Stage, PipelineErrorCode, PipelineEvent } from "./stages";
import type { Stage, PipelineErrorCode, PipelineEvent } from "./stages";

function providerErrorCode(err: unknown): PipelineErrorCode {
  if (!(err instanceof ProviderError)) return "internal";
  switch (err.code) {
    case "timeout":
      return "provider_timeout";
    case "rate_limited":
      return "provider_rate_limited";
    case "auth":
    case "not_configured":
      return "provider_auth";
    case "bad_response":
      return "provider_bad_response";
    default:
      return "provider_unavailable";
  }
}

/**
 * Extraction with Boloza's quality checks. AI output that is well-formed but wrong (invented
 * numbers, copied or repeated text, wrong language, slang, "verified" claims) is sent back once
 * with the reasons; a second failure is an error, never silently shown. The rule-based engine
 * keeps the citizen's own words by design, so only the clean-up applies to it.
 */
export async function extractChecked(provider: ExtractionProvider, input: ExtractInput): Promise<Extraction> {
  const first = await provider.extract(input);
  if (provider.engine !== "ai") return cleanExtraction(first);
  const issues = validateExtraction(first, { source: input.text, outputLanguage: input.outputLanguage });
  if (!issues.length) return cleanExtraction(first);
  const second = await provider.extract({ ...input, feedback: issues });
  const again = validateExtraction(second, { source: input.text, outputLanguage: input.outputLanguage });
  if (!again.length) return cleanExtraction(second);
  // Models write English most reliably. Rather than fail, a Kannada/Telugu/Hindi complaint that
  // fails twice is written once more in English (the citizen's words are kept alongside it).
  if (input.outputLanguage !== "en") {
    const english = await provider.extract({ ...input, outputLanguage: "en", feedback: undefined });
    const issuesEn = validateExtraction(english, { source: input.text, outputLanguage: "en" });
    if (!issuesEn.length) return cleanExtraction({ ...english, translated_text: null });
    again.push(...issuesEn);
  }
  throw new ProviderError("bad_response", provider.name, `Generated complaint failed quality checks: ${again.join(" ")}`, true);
}

/** Steps 4–5 shared by first-pass processing and clarification answers. */
function finalize(draft: Complaint, lang: Lang, now: string): Complaint {
  const category = getCategory(draft.category);
  const signals = new Set<HazardSignal>(draft.hazard_signals);
  for (const s of category?.impliedSignals ?? []) signals.add(s);
  const hazard_signals = [...signals];
  const urgency = computeUrgency(hazard_signals, isLongDuration(draft.duration.value));

  // A city named anywhere in the citizen's own words (or their answers) is a stated fact we can use for lookup.
  const city = findCity(draft.location.city, draft.location.text, draft.location.area, draft.landmark.value, draft.original_transcript);
  // Record that city on the location when the citizen named it but it wasn't captured separately.
  const location =
    city && !draft.location.city && (draft.location.text || draft.location.area) && findCity(draft.original_transcript, draft.location.text, draft.location.area)?.id === city.id
      ? { ...draft.location, city: city.name }
      : draft.location;
  const dept = lookupDepartment(category?.departmentType ?? null, city?.id ?? null);

  const next: Complaint = {
    ...draft,
    location,
    hazard_signals,
    urgency,
    suggested_department: dept
      ? {
          id: dept.id,
          name: dept.name,
          city: city!.name,
          homepage: dept.homepage,
          grievance_url: dept.grievance_url,
          helpline: dept.helpline,
          verified_on: dept.verified_on,
          note: dept.note,
          // A city match is a suggestion, not a confirmed jurisdiction: record what it was based on.
          basis: draft.location.source === "map" && findCity(draft.location.city)?.id === city!.id ? "map_city" : "stated_city",
          caveat: dept.types.includes("municipal_corporation") && mentionsHighway(draft.original_transcript, draft.location.text, draft.landmark.value) ? "highway" : null,
        }
      : null,
    department_source: dept ? "verified_directory" : "unavailable",
    updated_at: now,
  };
  const { missing, next: question } = findMissing(next, category, lang);
  next.missing_fields = missing;
  next.clarification_question = question;
  next.ready_for_review = question === null;
  next.processing_status = question ? "needs_clarification" : "ready_for_review";
  return next;
}

function outputLanguage(draft: Pick<Complaint, "original_language" | "detected_language">): Lang {
  if (draft.original_language !== "auto") return draft.original_language;
  return draft.detected_language ?? "en";
}

export interface PipelineDeps {
  provider: ExtractionProvider;
  now?: () => string;
  newId?: () => string;
}

export async function* runPipeline(req: ProcessRequest, deps: PipelineDeps): AsyncGenerator<PipelineEvent> {
  const now = deps.now ?? (() => new Date().toISOString());
  const { provider } = deps;
  const canUseRules = provider.engine === "ai";
  let stage: Stage = "understand";

  try {
    // 1. Understand: language from the citizen's choice, otherwise from the script they used.
    yield { type: "stage", stage, status: "active" };
    const script = detectScript(req.text);
    const languageHint: Lang | null = req.language !== "auto" ? req.language : script.language;
    yield { type: "stage", stage, status: "done" };

    // 2. Identify the civic issue.
    stage = "identify";
    yield { type: "stage", stage, status: "active" };
    const cls = await provider.classify({ text: req.text, languageHint });
    if (!cls.is_civic_issue) {
      yield { type: "error", stage, code: "not_civic_issue", retryable: false, canUseRules: false };
      return;
    }
    const detected: Lang | null = cls.detected_language ?? script.language;
    yield { type: "meta", engine: provider.engine, provider: provider.name, detected_language: detected };
    const category = cls.category === "unknown" ? undefined : getCategory(cls.category);
    const subcategory = category?.subcategories.some((s) => s.id === cls.subcategory) ? cls.subcategory : null;
    yield { type: "stage", stage, status: "done" };

    const lang = req.language !== "auto" ? req.language : detected ?? "en";

    // 3. Extract details (only with a known category; otherwise we ask first).
    stage = "extract";
    yield { type: "stage", stage, status: "active" };
    const ext = category ? await extractChecked(provider, { text: req.text, category, subcategory, outputLanguage: lang }) : null;

    // Grounding: drop any place name the citizen did not actually say.
    const locText = ext && isGrounded(ext.location_text, req.text) ? ext.location_text : null;
    const area = ext && isGrounded(ext.area, req.text) ? ext.area : null;
    const city = ext && isGrounded(ext.city, req.text) ? ext.city : null;
    const landmark = ext && isGrounded(ext.landmark, req.text) ? ext.landmark : null;
    const stated = (v: string | null) => (v ? { value: v, source: "stated" as const } : emptyFact());

    const attached = req.location ?? null;
    const location: Complaint["location"] =
      attached?.text
        ? attached
        : locText || area || city
        ? {
            text: locText ?? area ?? city,
            area,
            city,
            source: "stated",
            coordinates: attached?.coordinates ?? null,
          }
        : attached ?? { text: null, area: null, city: null, source: null, coordinates: null };
    yield { type: "stage", stage, status: "done" };

    // 4. Check missing information.
    stage = "check";
    yield { type: "stage", stage, status: "active" };
    const ts = now();
    const base: Complaint = {
      complaint_id: deps.newId?.() ?? randomUUID(),
      category: category?.id ?? null,
      subcategory,
      title: ext?.title ?? req.text.slice(0, 80),
      description: ext?.description ?? req.text,
      original_transcript: req.text,
      input_mode: req.input_mode,
      original_language: req.language,
      detected_language: detected,
      translated_text: lang === "en" ? null : ext?.translated_text ?? null,
      requested_action: ext?.requested_action ?? null,
      potential_risk: ext?.potential_risk ?? null,
      location,
      landmark: req.landmark?.value ? req.landmark : stated(landmark),
      duration: stated(ext?.duration ?? null),
      observed_date: stated(ext?.observed_date ?? null),
      frequency: stated(ext?.frequency ?? null),
      reported_impact: stated(ext?.reported_impact ?? null),
      hazard_signals: ext?.hazard_signals ?? [],
      urgency: { level: "low", reasons: [], basis: "rules" },
      evidence_references: req.evidence_references,
      missing_fields: [],
      skipped_fields: [],
      clarification_question: null,
      suggested_department: null,
      department_source: "unavailable",
      processing_engine: provider.engine,
      processing_status: "processing",
      ready_for_review: false,
      created_at: ts,
      updated_at: ts,
    };
    yield { type: "stage", stage, status: "done" };

    // 5. Prepare: urgency rules, verified department lookup, next question.
    stage = "prepare";
    yield { type: "stage", stage, status: "active" };
    const draft = ComplaintSchema.safeParse(finalize(base, lang, ts));
    if (!draft.success) {
      yield { type: "error", stage, code: "invalid_output", retryable: true, canUseRules };
      return;
    }
    yield { type: "stage", stage, status: "done" };

    if (draft.data.clarification_question) {
      yield { type: "clarify", draft: draft.data };
      return;
    }
    yield { type: "stage", stage: "ready", status: "done" };
    yield { type: "result", draft: draft.data };
  } catch (err) {
    const code = providerErrorCode(err);
    const retryable = err instanceof ProviderError ? err.retryable : true;
    // Provider messages carry status codes and quality-check reasons only — never keys or the citizen's text.
    if (err instanceof ProviderError) console.warn(`[pipeline] ${stage} failed: ${err.code}: ${err.message}`);
    yield { type: "error", stage, code, retryable, canUseRules: canUseRules && code !== "internal" };
  }
}

/**
 * Applies a clarification answer. The answer is stored verbatim with source "answered" — Boloza
 * does not reinterpret what the citizen typed. Then steps 4–5 run again.
 */
export async function* runClarification(req: ClarifyRequest, deps: PipelineDeps): AsyncGenerator<PipelineEvent> {
  const now = deps.now ?? (() => new Date().toISOString());
  const answer = req.answer?.trim() || null;
  const d: Complaint = structuredClone(req.draft);
  const lang = outputLanguage(d);

  yield { type: "stage", stage: "check", status: "active" };
  if (req.skip || !answer) {
    if (!d.skipped_fields.includes(req.field)) d.skipped_fields.push(req.field);
  } else if (req.field === "category") {
    const cat = getCategory(answer);
    if (!cat) {
      yield { type: "error", stage: "check", code: "invalid_output", retryable: false, canUseRules: false };
      return;
    }
    d.category = cat.id;
    d.subcategory = null;
    yield { type: "stage", stage: "check", status: "done" };
    // Category was unknown, so details were never extracted. Do that now with the chosen category.
    yield { type: "stage", stage: "extract", status: "active" };
    try {
      const ext = await extractChecked(deps.provider, { text: d.original_transcript, category: cat, subcategory: null, outputLanguage: lang });
      d.title = ext.title;
      d.description = ext.description;
      d.requested_action = ext.requested_action;
      d.potential_risk = ext.potential_risk;
      if (lang !== "en") d.translated_text = ext.translated_text;
      const keep = (cur: Complaint["landmark"], v: string | null, grounded = true) =>
        cur.value || !v || !grounded ? cur : { value: v, source: "stated" as const };
      d.landmark = keep(d.landmark, ext.landmark, isGrounded(ext.landmark, d.original_transcript));
      d.duration = keep(d.duration, ext.duration);
      d.observed_date = keep(d.observed_date, ext.observed_date);
      d.frequency = keep(d.frequency, ext.frequency);
      d.reported_impact = keep(d.reported_impact, ext.reported_impact);
      d.hazard_signals = [...new Set([...d.hazard_signals, ...ext.hazard_signals])];
      const locText = isGrounded(ext.location_text, d.original_transcript) ? ext.location_text : null;
      if (!d.location.text && locText) {
        d.location = {
          ...d.location,
          text: locText,
          area: isGrounded(ext.area, d.original_transcript) ? ext.area : null,
          city: isGrounded(ext.city, d.original_transcript) ? ext.city : null,
          source: "stated",
        };
      }
    } catch (err) {
      yield { type: "error", stage: "extract", code: providerErrorCode(err), retryable: true, canUseRules: deps.provider.engine === "ai" };
      return;
    }
    yield { type: "stage", stage: "extract", status: "done" };
    yield { type: "stage", stage: "check", status: "active" };
  } else if (req.field === "location") {
    d.location = { ...d.location, text: answer, source: "answered" };
  } else if (req.field === "duration" && isBareNumber(answer)) {
    // "6" — six what? Ask for the unit instead of guessing one.
    yield { type: "stage", stage: "check", status: "done" };
    yield { type: "clarify", draft: { ...d, clarification_question: { field: "duration", required: false, question: durationUnitQuestion(answer, lang) }, processing_status: "needs_clarification", ready_for_review: false } };
    return;
  } else {
    d[req.field] = { value: answer, source: "answered" };
  }
  yield { type: "stage", stage: "check", status: "done" };

  yield { type: "stage", stage: "prepare", status: "active" };
  const parsed = ComplaintSchema.safeParse(finalize(d, lang, now()));
  if (!parsed.success) {
    yield { type: "error", stage: "prepare", code: "invalid_output", retryable: false, canUseRules: false };
    return;
  }
  yield { type: "stage", stage: "prepare", status: "done" };
  if (parsed.data.clarification_question) {
    yield { type: "clarify", draft: parsed.data };
    return;
  }
  yield { type: "stage", stage: "ready", status: "done" };
  yield { type: "result", draft: parsed.data };
}

/** Recomputes urgency, department, missing fields after a citizen edit. */
export function recompute(d: Complaint, now = new Date().toISOString()): Complaint {
  return finalize(d, outputLanguage(d), now);
}

/** Serialises pipeline events as newline-delimited JSON for streaming to the browser. */
export function ndjsonStream(events: AsyncGenerator<PipelineEvent>): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    async pull(controller) {
      const { value, done } = await events.next();
      if (done) controller.close();
      else controller.enqueue(enc.encode(JSON.stringify(value) + "\n"));
    },
    async cancel() {
      await events.return(undefined);
    },
  });
}
