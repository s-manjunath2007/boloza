import type { Complaint } from "@/lib/schema/complaint";
import type { Lang } from "@/lib/languages";

/** Shared with the browser: no server-only imports here. */
export const STAGES = ["understand", "identify", "extract", "check", "prepare", "ready"] as const;
export type Stage = (typeof STAGES)[number];

export type PipelineErrorCode =
  | "not_civic_issue"
  | "provider_timeout"
  | "provider_rate_limited"
  | "provider_auth"
  | "provider_bad_response"
  | "provider_unavailable"
  | "invalid_output"
  | "internal";

export type PipelineEvent =
  | { type: "stage"; stage: Stage; status: "active" | "done" }
  | { type: "meta"; engine: "ai" | "rules"; provider: string; detected_language: Lang | null }
  | { type: "clarify"; draft: Complaint }
  | { type: "result"; draft: Complaint }
  | { type: "error"; stage: Stage | null; code: PipelineErrorCode; retryable: boolean; canUseRules: boolean };

