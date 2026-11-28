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
  return `You turn a citizen's description of a public infrastructure problem into a structured complaint.
Category already identified: ${input.category.id} (${input.category.description}).
STRICT RULES — never break these:
1. Use only information the citizen explicitly stated. Never invent or assume locations, landmarks, dates, durations, numbers, names or impacts.
2. Any field the citizen did not state must be null.
3. location_text, area, city and landmark are short place NAMES only (a few words), copied exactly as the citizen said them (same script, no translation, no added words).
   - location_text: the named street/area/locality, e.g. "Indiranagar 100 Feet Road" or "Sector 15". area: the locality name. city: the city name.
   - landmark: a named place the problem is near or opposite, e.g. "Kukatpally bus stop", without words like "near"/"ಹತ್ತಿರ"/"దగ్గర"/"के पास".
   - Never put the problem description or a whole sentence in these fields.
   - Unnamed references such as "our road", "our street", "this area", "ನಮ್ಮ ರಸ್ತೆ", "మా వీధి", "हमारी गली" are NOT locations: use null.
4. title: one short, factual line (max 12 words) in ${out}.
5. description: 2–4 clear sentences in ${out} describing the problem using only stated facts. Write in third person, neutral tone.
6. translated_text: ${input.outputLanguage === "en" ? "null (the complaint is already in English)." : "a faithful English translation of the citizen's original words."}
7. reported_impact: how the citizen said it affects people, in ${out}, or null.
8. hazard_signals: only signals clearly supported by the text, from the allowed list.
Respond only with JSON matching the schema.`;
}

export class GroqExtractionProvider implements ExtractionProvider {
  readonly name = "Groq";
  readonly engine = "ai" as const;
  constructor(private opts: GroqOptions) {}

  /** Total tokens used by the last successful call (for diagnostics; never includes content). */
  lastUsage: { model: string; tokens: number } | null = null;

  private async complete<T>(system: string, user: string, schemaName: string, jsonSchema: object, zod: ZodType<T>): Promise<T> {
    const models = [this.opts.model, ...(this.opts.fallbackModels ?? []).filter((m) => m && m !== this.opts.model)];
    let rateLimited: ProviderError | null = null;
    for (const model of models) {
      try {
        return await this.completeWith(model, system, user, schemaName, jsonSchema, zod);
      } catch (err) {
        // Only a rate limit moves on to the next model; auth, bad output and outages surface directly.
        if (err instanceof ProviderError && err.code === "rate_limited") {
          rateLimited = err;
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
      temperature: 0.1,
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
    if (model.startsWith("openai/gpt-oss")) body.reasoning_effort = "low";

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
      if (parsed.success) return parsed.data;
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
    return this.complete(extractSystem(input), `${sub}Citizen's report:\n"""${input.text}"""`, "complaint", EXTRACT_SCHEMA, ExtractionSchema);
  }
}
