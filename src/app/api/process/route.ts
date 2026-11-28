import { getExtractionProvider } from "@/lib/providers";
import { ndjsonStream, runPipeline } from "@/lib/pipeline/pipeline";
import { ProcessRequestSchema } from "@/lib/schema/complaint";
import { apiError, sameOrigin } from "@/lib/api";
import { limitRequest } from "@/lib/ratelimit";
import { getBackend } from "@/lib/backend";
import { config } from "@/lib/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Two AI calls with timeouts and a possible model fallback; keep well under the platform limit.
export const maxDuration = 60;

export async function POST(req: Request) {
  if (!sameOrigin(req)) return apiError(403, "forbidden", "Cross-site request blocked.");
  const body = await req.json().catch(() => null);
  const parsed = ProcessRequestSchema.safeParse(body);
  if (!parsed.success) {
    const tooShort = parsed.error.issues.some((i) => i.message === "too_short");
    return apiError(400, tooShort ? "too_short" : "invalid_request", tooShort ? "Please describe the problem in a little more detail." : "Invalid request.");
  }

  // Processing doesn't need an identity; it's only used to verify attached photos and for limits.
  const b = await getBackend({ create: false }).catch(() => null);
  const owner = b?.ok ? b.owner : null;
  const rl = limitRequest(req, "proc", owner, config.rateLimitPerMinute);
  if (!rl.ok) return apiError(429, "rate_limited", "Too many requests. Please wait a moment.", { "Retry-After": String(rl.retryAfterSec) });

  const input = parsed.data;
  // Only keep evidence ids this visitor actually uploaded.
  input.evidence_references =
    b?.ok && input.evidence_references.length ? await b.store.ownedEvidence(b.owner, input.evidence_references).catch(() => []) : [];

  const provider = getExtractionProvider(input.engine);
  return new Response(ndjsonStream(runPipeline(input, { provider })), {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" },
  });
}
