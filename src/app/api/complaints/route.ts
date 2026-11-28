import { NextResponse } from "next/server";
import { z } from "zod";
import { ComplaintSchema } from "@/lib/schema/complaint";
import { recompute } from "@/lib/pipeline/pipeline";
import { apiError, backendError, sameOrigin } from "@/lib/api";
import { getBackend } from "@/lib/backend";
import { limitRequest } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const b = await getBackend({ create: false });
  if (!b.ok) return b.reason === "no_identity" ? NextResponse.json({ complaints: [] }) : backendError(b.reason);
  try {
    const records = await b.store.listComplaints(b.owner);
    return NextResponse.json({ complaints: records }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("[complaints] list failed", (err as Error).message);
    return apiError(500, "load_failed", "Couldn't load complaints.");
  }
}

const SaveSchema = z.object({ complaint: ComplaintSchema });

export async function POST(req: Request) {
  if (!sameOrigin(req)) return apiError(403, "forbidden", "Cross-site request blocked.");
  const parsed = SaveSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return apiError(400, "invalid_complaint", "The complaint is incomplete or invalid.");

  const b = await getBackend({ create: true });
  if (!b.ok) return backendError(b.reason);
  const rl = limitRequest(req, "save", b.owner, 30);
  if (!rl.ok) return apiError(429, "rate_limited", "Too many requests. Please wait a moment.", { "Retry-After": String(rl.retryAfterSec) });

  try {
    const c = parsed.data.complaint;
    // Never trust evidence ids or derived fields from the browser.
    c.evidence_references = await b.store.ownedEvidence(b.owner, c.evidence_references);
    const complaint = { ...recompute(c), processing_status: "saved" as const, clarification_question: null, ready_for_review: true };
    const record = await b.store.saveComplaint(b.owner, complaint, "saved");
    return NextResponse.json({ record }, { status: 201 });
  } catch (err) {
    if ((err as Error).message === "conflict") return apiError(409, "conflict", "This complaint can't be saved.");
    console.error("[complaints] save failed", (err as Error).message);
    return apiError(500, "save_failed", "Saving failed. Please try again.");
  }
}
