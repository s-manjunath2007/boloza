import { z } from "zod";
import { CATEGORY_IDS, COMPLAINT_FIELDS, HAZARD_SIGNALS } from "@/lib/taxonomy/categories";
import { LANGUAGES } from "@/lib/languages";

export const LangSchema = z.enum(LANGUAGES);
export const LangChoiceSchema = z.union([LangSchema, z.literal("auto")]);

/**
 * Where a fact came from. This is how Boloza keeps "what the citizen said" separate from
 * anything generated:
 *  - stated:   extracted from the citizen's own description
 *  - answered: the citizen's answer to a clarification question (kept verbatim)
 *  - edited:   typed or corrected by the citizen on the review screen
 *  - gps:      device location, collected only after the citizen pressed "Use my location"
 *  - map:      a point or mapped place the citizen chose on the OpenStreetMap picker
 */
export const FactSourceSchema = z.enum(["stated", "answered", "edited", "gps", "map"]);
export type FactSource = z.infer<typeof FactSourceSchema>;

const shortText = z.string().trim().min(1).max(500);

export const FactSchema = z.object({
  value: shortText.nullable(),
  source: FactSourceSchema.nullable(),
});
export type Fact = z.infer<typeof FactSchema>;
export const emptyFact = (): Fact => ({ value: null, source: null });

export const CoordinatesSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracy_m: z.number().min(0).max(100000).nullable(),
});

export const LocationSchema = z.object({
  /** Free-text location in the citizen's words (street, area, city). */
  text: shortText.nullable(),
  area: z.string().trim().max(200).nullable(),
  city: z.string().trim().max(120).nullable(),
  source: FactSourceSchema.nullable(),
  coordinates: CoordinatesSchema.nullable(),
});
export type ComplaintLocation = z.infer<typeof LocationSchema>;

export const UrgencySchema = z.object({
  /** Boloza now sets low, medium or high. "critical" is accepted only so older saved complaints still load. */
  level: z.enum(["low", "medium", "high", "critical"]),
  /** Machine-readable reasons; the UI renders them in the citizen's language. */
  reasons: z.array(z.enum(HAZARD_SIGNALS).or(z.literal("long_duration"))).max(20),
  basis: z.literal("rules"),
});
export type Urgency = z.infer<typeof UrgencySchema>;

export const DepartmentSuggestionSchema = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  homepage: z.string().url(),
  grievance_url: z.string().url().nullable(),
  helpline: z.string().nullable(),
  verified_on: z.string(),
  note: z.string().nullable(),
  /**
   * How the authority was matched. Boloza has no ward-level jurisdiction data, so a match is a
   * suggestion based on the city — never a confirmed jurisdiction.
   *  - stated_city: the city was named in the citizen's words or answers
   *  - map_city:    the city came from the address of the point chosen on the map
   */
  basis: z.enum(["stated_city", "map_city"]).default("stated_city"),
  /** Extra caution shown with the suggestion. "highway": highways are often maintained by another agency. */
  caveat: z.enum(["highway"]).nullable().default(null),
});

export const ProcessingEngineSchema = z.enum(["ai", "rules"]);

export const STATUSES = [
  "draft",
  "processing",
  "needs_clarification",
  "ready_for_review",
  "saved",
  "exported",
  "submitted_externally",
  "submission_failed",
] as const;
export const StatusSchema = z.enum(STATUSES);
export type ComplaintStatus = z.infer<typeof StatusSchema>;

export const ClarificationSchema = z.object({
  field: z.enum([...COMPLAINT_FIELDS, "category"]),
  question: z.string(),
  required: z.boolean(),
});
export type Clarification = z.infer<typeof ClarificationSchema>;

export const ComplaintSchema = z.object({
  complaint_id: z.string().uuid(),
  category: z.enum(CATEGORY_IDS).nullable(),
  subcategory: z.string().max(80).nullable(),
  /** Generated summary title. Always labelled as generated in the UI. */
  title: z.string().trim().min(1).max(160),
  /** Generated structured description, or the citizen's own words when no AI was used. */
  description: z.string().trim().min(1).max(4000),
  original_transcript: z.string().trim().min(1).max(5000),
  input_mode: z.enum(["voice", "text"]),
  original_language: LangChoiceSchema,
  detected_language: LangSchema.nullable(),
  /** Professional English version of the complaint, when it is written in another language. AI only. */
  translated_text: z.string().max(5000).nullable(),
  /** What the citizen asks the authority to do, phrased politely. Generated; editable. */
  requested_action: z.string().trim().max(400).nullable().default(null),
  /**
   * Risk implied by the problem that the citizen did NOT report as having happened
   * (e.g. "could make the road unsafe after dark"). Always shown labelled as an assessment.
   */
  potential_risk: z.string().trim().max(500).nullable().default(null),
  location: LocationSchema,
  landmark: FactSchema,
  duration: FactSchema,
  observed_date: FactSchema,
  frequency: FactSchema,
  reported_impact: FactSchema,
  hazard_signals: z.array(z.enum(HAZARD_SIGNALS)).max(HAZARD_SIGNALS.length),
  urgency: UrgencySchema,
  evidence_references: z.array(z.string().uuid()).max(4),
  missing_fields: z.array(z.enum([...COMPLAINT_FIELDS, "category"])),
  skipped_fields: z.array(z.enum([...COMPLAINT_FIELDS, "category"])),
  clarification_question: ClarificationSchema.nullable(),
  suggested_department: DepartmentSuggestionSchema.nullable(),
  department_source: z.enum(["verified_directory", "unavailable"]),
  processing_engine: ProcessingEngineSchema,
  processing_status: StatusSchema,
  ready_for_review: z.boolean(),
  created_at: z.string(),
  updated_at: z.string(),
});
export type Complaint = z.infer<typeof ComplaintSchema>;

/** Fields a citizen may change on the review screen. Everything else is system-managed. */
export const ComplaintEditSchema = z
  .object({
    category: z.enum(CATEGORY_IDS).nullable(),
    subcategory: z.string().max(80).nullable(),
    title: z.string().trim().min(1).max(160),
    description: z.string().trim().min(1).max(4000),
    requested_action: z.string().trim().max(400).nullable(),
    potential_risk: z.string().trim().max(500).nullable(),
    location: LocationSchema,
    landmark: FactSchema,
    duration: FactSchema,
    observed_date: FactSchema,
    frequency: FactSchema,
    reported_impact: FactSchema,
    evidence_references: z.array(z.string().uuid()).max(4),
  })
  .partial();
export type ComplaintEdit = z.infer<typeof ComplaintEditSchema>;

export const ProcessRequestSchema = z.object({
  text: z.string().trim().min(8, "too_short").max(5000, "too_long"),
  language: LangChoiceSchema,
  input_mode: z.enum(["voice", "text"]),
  /** Location the citizen chose to attach before processing. */
  location: LocationSchema.nullable().optional(),
  /** A landmark the citizen picked from mapped places nearby. */
  landmark: FactSchema.nullable().optional(),
  evidence_references: z.array(z.string().uuid()).max(4).default([]),
  engine: ProcessingEngineSchema.optional(),
});
export type ProcessRequest = z.infer<typeof ProcessRequestSchema>;

export const ClarifyRequestSchema = z.object({
  draft: ComplaintSchema,
  field: z.enum([...COMPLAINT_FIELDS, "category"]),
  answer: z.string().trim().max(500).nullable(),
  skip: z.boolean().default(false),
});
export type ClarifyRequest = z.infer<typeof ClarifyRequestSchema>;
