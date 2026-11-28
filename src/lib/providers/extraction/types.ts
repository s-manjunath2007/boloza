import { z } from "zod";
import { CATEGORY_IDS, HAZARD_SIGNALS, type CategoryDefinition } from "@/lib/taxonomy/categories";
import { LANGUAGES, type Lang } from "@/lib/languages";

/** Validated shape of the classification step. Provider output that doesn't match is rejected. */
export const ClassificationSchema = z.object({
  is_civic_issue: z.boolean(),
  category: z.enum([...CATEGORY_IDS, "unknown"]),
  subcategory: z.string().max(80).nullable(),
  detected_language: z
    .enum([...LANGUAGES, "unknown"])
    .nullable()
    .transform((v) => (v === "unknown" ? null : v)),
  confidence: z.enum(["low", "medium", "high"]),
});
export type Classification = z.infer<typeof ClassificationSchema>;

const nullableText = (max: number) =>
  z
    .string()
    .max(max)
    .nullable()
    // Models without strict schema support sometimes omit optional details; treat that as "not stated".
    .optional()
    .transform((v) => (v && v.trim() ? v.trim() : null));

/** Validated shape of the extraction step. Unknown values must be null — never guessed. */
export const ExtractionSchema = z.object({
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().min(1).max(4000),
  translated_text: nullableText(5000),
  location_text: nullableText(500),
  area: nullableText(200),
  city: nullableText(120),
  landmark: nullableText(500),
  duration: nullableText(500),
  observed_date: nullableText(500),
  frequency: nullableText(500),
  reported_impact: nullableText(500),
  requested_action: nullableText(400),
  potential_risk: nullableText(500),
  hazard_signals: z.array(z.enum(HAZARD_SIGNALS)).max(HAZARD_SIGNALS.length),
});
export type Extraction = z.infer<typeof ExtractionSchema>;

export interface ClassifyInput {
  text: string;
  languageHint: Lang | null;
}

export interface ExtractInput {
  text: string;
  category: CategoryDefinition;
  subcategory: string | null;
  outputLanguage: Lang;
  /** Reasons a previous answer was rejected by Boloza's quality checks (second attempt only). */
  feedback?: string[];
}

export interface ExtractionProvider {
  readonly name: string;
  readonly engine: "ai" | "rules";
  classify(input: ClassifyInput): Promise<Classification>;
  extract(input: ExtractInput): Promise<Extraction>;
}
