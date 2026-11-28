import { getExtractionProvider } from "@/lib/providers";
import { ndjsonStream, runClarification } from "@/lib/pipeline/pipeline";
import { ClarifyRequestSchema } from "@/lib/schema/complaint";
import { apiError, sameOrigin } from "@/lib/api";
import { limitRequest } from "@/lib/ratelimit";
import { config } from "@/lib/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
  if (!sameOrigin(req)) return apiError(403, "forbidden", "Cross-site request blocked.");
  const rl = limitRequest(req, "clarify", null, config.rateLimitPerMinute * 2);
  if (!rl.ok) return apiError(429, "rate_limited", "Too many requests. Please wait a moment.", { "Retry-After": String(rl.retryAfterSec) });

  const parsed = ClarifyRequestSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return apiError(400, "invalid_request", "Invalid request.");

  const provider = getExtractionProvider(parsed.data.draft.processing_engine);
  return new Response(ndjsonStream(runClarification(parsed.data, { provider })), {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" },
  });
}
