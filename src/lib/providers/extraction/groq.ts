import { CATEGORIES, CATEGORY_IDS, HAZARD_SIGNALS } from "@/lib/taxonomy/categories";
import { LANGUAGES, LANGUAGE_META } from "@/lib/languages";
import { ProviderError, providerFetch } from "@/lib/providers/http";
import {
  ClassificationSchema,
  ExtractionSchema,
  type Classification,
  type ClassifyInput,
  type ExtractInput,
  type Extraction,
  type ExtractionProvider,
} from "./types";
import type { ZodType } from "zod";

export interface GroqOptions {
  apiKey: string;
  model: string;
  /** Tried in order when the primary model is rate limited (each Groq model has its own token budget). */
  fallbackModels?: string[];
  /**
   * Model for writing the complaint. Writing honestly in four languages needs a stronger model
   * than classification; it falls back to the classification model list when rate limited.
   */
  extractModel?: string;
  baseUrl: string;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

const nullableString = { type: ["string", "null"] };

const CLASSIFY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["is_civic_issue", "category", "subcategory", "detected_language", "confidence"],
  properties: {
    is_civic_issue: { type: "boolean" },
    category: { type: "string", enum: [...CATEGORY_IDS, "unknown"] },
    subcategory: nullableString,
    detected_language: { type: "string", enum: [...LANGUAGES, "unknown"] },
    confidence: { type: "string", enum: ["low", "medium", "high"] },
  },
};

const EXTRACT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "title",
    "description",
    "translated_text",
    "location_text",
    "area",
    "city",
    "landmark",
    "duration",
    "observed_date",
    "frequency",
    "reported_impact",
    "requested_action",
    "potential_risk",
    "hazard_signals",
  ],
  properties: {
    title: { type: "string" },
    description: { type: "string" },
    translated_text: nullableString,
    location_text: nullableString,
    area: nullableString,
    city: nullableString,
    landmark: nullableString,
    duration: nullableString,
    observed_date: nullableString,
    frequency: nullableString,
    reported_impact: nullableString,
    requested_action: nullableString,
    potential_risk: nullableString,
    hazard_signals: { type: "array", items: { type: "string", enum: [...HAZARD_SIGNALS] } },
  },
};

/** Models that support strict, constrained JSON-schema output on Groq (per Groq docs, Nov 2026). */
const STRICT_MODELS = /^(openai\/gpt-oss-|qwen\/|meta-models\/muse)/;

const taxonomyForPrompt = CATEGORIES.map(
  (c) => `- ${c.id}: ${c.description}${c.subcategories.length ? ` Subcategories: ${c.subcategories.map((s) => s.id).join(", ")}.` : ""}`,
).join("\n");

const CLASSIFY_SYSTEM = `You classify citizen reports about public infrastructure and civic services in India.
The citizen may write or speak in Kannada, Telugu, Hindi, English, romanised Indian languages, or a mix.
Choose exactly one category id from this list, or "unknown" if none fits:
${taxonomyForPrompt}
Rules:
- is_civic_issue is false only if the text is clearly not about a public problem (greetings, private disputes, spam).
- subcategory must be one of the listed subcategory ids for the chosen category, or null.
- detected_language: the main language the citizen used (kn, te, hi, en). Romanised Hindi counts as hi. "unknown" if unclear.
- Respond only with JSON matching the schema.`;

function extractSystem(input: ExtractInput): string {
  const out = LANGUAGE_META[input.outputLanguage].english;
  const en = input.outputLanguage === "en";
  return `You are a civic complaint writer for Boloza, an independent (non-government) civic reporting app in India.
You turn a citizen's informal report into a clear, professional complaint that an official can act on.
The citizen may speak Kannada, Telugu, Hindi, English, romanised Indian languages, or mix them with English, and may use slang ("bro", "anna", "yaar"). Understand the complete meaning, not just keywords.
Category already identified: ${input.category.id} (${input.category.description}).

HONESTY — never break these:
1. Use only what the citizen said. Never invent or assume locations, landmarks, dates, durations, counts, numbers, names, injuries, deaths, inspections, evidence or statements.
2. Do not exaggerate or add consequences. Do not add intensity, extent, timing or effects the citizen did not state — e.g. "completely", "all", "severe", "recently", "for some time" (ಕೆಲವು ಸಮಯದಿಂದ / कुछ समय से / కొంతకాలంగా), "daily", "obstructs traffic". If the citizen did not say how long, say nothing about time.
3. Harm the citizen describes is their report, not a verified fact: write "According to the complainant, …" / "the citizen reports that …" (or the natural equivalent in ${out}). Keep vague amounts vague ("many accidents" → "several accidents", never a number).
4. Any field the citizen did not state must be null.

WRITING — title, description, requested_action, reported_impact and potential_risk are ALL written in ${out}${en ? "" : ` (${out} script; names may stay as the citizen said them)`}. The examples below are in English only to show the idea — write yours in ${out}.
5. title: a specific headline naming the problem and, if stated, the place (max 12 words). Not generic ("Road problem"). No slang, no trailing full stop.
6. description: as many complete, grammatical sentences as the stated facts need — one fact, one sentence; at most 4. Never pad to reach a length. Neutral, respectful, formal register, using standard written spelling and vocabulary (correct colloquial or misspelt words, e.g. Kannada "ಗುಣಿ" → "ಗುಂಡಿ"; keep names exactly). Cover, only where stated: what the problem is and where; how long it has existed; how it affects people (as reported); conditions such as rain or darkness. Rewrite — never copy the citizen's sentences, never repeat a point, no filler, no greeting, no slang, and never mention what the citizen did not provide ("no further details were given"). Do not put the request (requested_action) or your risk assessment (potential_risk) in the description.
7. requested_action: one polite sentence addressed directly to the responsible authority, asking for the action this problem needs (e.g. "Please inspect and repair the potholes on this stretch."). Never tell the citizen to contact anyone. Do not name an authority.
8. potential_risk: one short sentence on the risk this problem plausibly poses that the citizen did NOT report as having happened, phrased as a possibility ("may", "could"). null if there is no clear risk or if it would only repeat the reported impact.
9. reported_impact: a short phrase, in ${out}, of an effect on people that the citizen actually reported (accidents, injuries, illness, damage, people unable to pass), e.g. "citizen reports several accidents". It is not a restatement of the problem itself. null if no effect was reported.
10. translated_text: ${en ? "null (the complaint is already in English)." : "a professional English version of the title line and description together (same facts, same honesty rules)."}

DETAILS — short values, null when not stated:
11. location_text: the most specific place described, as a short phrase built only from names the citizen said, e.g. "Highway near Reva University" or "Indiranagar 100 Feet Road". Keep names as the citizen said them. Unnamed references ("our road", "ನಮ್ಮ ರಸ್ತೆ", "మా వీధి", "हमारी गली") are not locations.
12. area: locality name only. city: city name only (e.g. "Bengaluru" even if said as "ಬೆಂಗಳೂರಿನ").
13. landmark: a named place the problem is near or opposite, without words like "near"/"ಪಕ್ಕದಲ್ಲಿ"/"దగ్గర"/"के पास"; null if it would duplicate location_text.
14. duration: how long it has existed, with its unit exactly as said ("6 days", "two weeks", "since Monday"). If the citizen gave a number without a unit, use null.
15. observed_date, frequency: only if stated.
16. hazard_signals: only signals clearly supported by the text. accident_reported / injury_reported only when the citizen says accidents/injuries actually happened.
Respond only with JSON matching the schema.`;
}

export class GroqExtractionProvider implements ExtractionProvider {
  readonly name = "Groq";
  readonly engine = "ai" as const;
  constructor(private opts: GroqOptions) {}

  /** Total tokens used by the last successful call (for diagnostics; never includes content). */
  lastUsage: { model: string; tokens: number } | null = null;

  private async complete<T>(system: string, user: string, schemaName: string, jsonSchema: object, zod: ZodType<T>, first = this.opts.model): Promise<T> {
    const models = [...new Set([first, this.opts.model, ...(this.opts.fallbackModels ?? [])].filter(Boolean))];
    let rateLimited: ProviderError | null = null;
    for (const model of models) {
      try {
        return await this.completeWith(model, system, user, schemaName, jsonSchema, zod);
      } catch (err) {
        // Only a rate limit moves on to the next model; auth, bad output and outages surface directly.
        if (err instanceof ProviderError && err.code === "rate_limited") {
          rateLimited = err;
          console.warn(`[groq] ${model} rate limited; trying the next model`);
          continue;
        }
        throw err;
      }
    }
    throw rateLimited ?? new ProviderError("unavailable", this.name, "No Groq model available.", true);
  }

  private async completeWith<T>(model: string, system: string, user: string, schemaName: string, jsonSchema: object, zod: ZodType<T>): Promise<T> {
    const strict = STRICT_MODELS.test(model);
    const body: Record<string, unknown> = {
      model,
      temperature: 0,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      response_format: strict
        ? { type: "json_schema", json_schema: { name: schemaName, strict: true, schema: jsonSchema } }
        : { type: "json_object" },
    };
    // gpt-oss models reason before answering; extraction needs little of it and reasoning tokens
    // count against the per-minute budget.
    // Classification needs little reasoning; writing an honest complaint benefits from more.
    if (model.startsWith("openai/gpt-oss")) body.reasoning_effort = schemaName === "complaint" ? "medium" : "low";

    // Malformed output gets one more attempt; network-level retries happen inside providerFetch.
    let lastIssue = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await providerFetch(
        `${this.opts.baseUrl}/chat/completions`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${this.opts.apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
        { provider: this.name, timeoutMs: this.opts.timeoutMs, fetchImpl: this.opts.fetchImpl },
      );
      let content: unknown;
      try {
        const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }>; usage?: { total_tokens?: number } };
        this.lastUsage = { model, tokens: json.usage?.total_tokens ?? 0 };
        content = JSON.parse(json.choices?.[0]?.message?.content ?? "");
      } catch {
        lastIssue = "response was not valid JSON";
        continue;
      }
      const parsed = zod.safeParse(content);
      if (parsed.success) {
        console.info(`[groq] ${schemaName} answered by ${model} (${this.lastUsage?.tokens ?? 0} tokens)`);
        return parsed.data;
      }
      lastIssue = "response did not match the complaint schema";
    }
    throw new ProviderError("bad_response", this.name, `The AI ${lastIssue}.`, true);
  }

  classify(input: ClassifyInput): Promise<Classification> {
    const hint = input.languageHint ? `Language selected or detected from script: ${input.languageHint}.\n` : "";
    return this.complete(CLASSIFY_SYSTEM, `${hint}Citizen's report:\n"""${input.text}"""`, "classification", CLASSIFY_SCHEMA, ClassificationSchema);
  }

  extract(input: ExtractInput): Promise<Extraction> {
    const sub = input.subcategory ? `Subcategory: ${input.subcategory}.\n` : "";
    const fix = input.feedback?.length
      ? `\n\nYour previous answer was rejected for these reasons. Write a new answer that fixes them:\n${input.feedback.map((f) => `- ${f}`).join("\n")}`
      : "";
    return this.complete(extractSystem(input), `${sub}Citizen's report:\n"""${input.text}"""${fix}`, "complaint", EXTRACT_SCHEMA, ExtractionSchema, this.opts.extractModel || this.opts.model);
  }
}
