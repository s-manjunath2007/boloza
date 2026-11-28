import { NextResponse } from "next/server";
import { z } from "zod";
import { ComplaintEditSchema } from "@/lib/schema/complaint";
import { recompute } from "@/lib/pipeline/pipeline";
import { apiError, backendError, sameOrigin, UUID_RE } from "@/lib/api";
import { getBackend } from "@/lib/backend";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };
const notFound = () => apiError(404, "not_found", "Complaint not found.");

async function resolve(ctx: Ctx) {
  const { id } = await ctx.params;
  if (!UUID_RE.test(id)) return { error: notFound() } as const;
  const b = await getBackend({ create: false });
  if (!b.ok) return { error: b.reason === "no_identity" ? notFound() : backendError(b.reason) } as const;
  return { id, store: b.store, owner: b.owner } as const;
}

function failed(op: string, err: unknown) {
  console.error(`[complaint] ${op} failed`, (err as Error).message);
  return apiError(500, `${op}_failed`, "Something went wrong. Please try again.");
}

export async function GET(_req: Request, ctx: Ctx) {
  const r = await resolve(ctx);
  if ("error" in r) return r.error;
  try {
    const record = await r.store.getComplaint(r.owner, r.id);
    if (!record) return notFound();
    const events = await r.store.listEvents(r.owner, r.id);
    return NextResponse.json({ record, events }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return failed("load", err);
  }
}

const PatchSchema = z.object({
  edit: ComplaintEditSchema.optional(),
  /** Only "exported" can be set by the client. External submission states require a real integration. */
  mark: z.enum(["exported"]).optional(),
  export_format: z.enum(["text", "print", "copy", "share"]).optional(),
});

export async function PATCH(req: Request, ctx: Ctx) {
  if (!sameOrigin(req)) return apiError(403, "forbidden", "Cross-site request blocked.");
  const parsed = PatchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return apiError(400, "invalid_request", "Some fields are invalid.");
  const r = await resolve(ctx);
  if ("error" in r) return r.error;

  try {
    const record = await r.store.getComplaint(r.owner, r.id);
    if (!record) return notFound();
    let updated = record;
    if (parsed.data.edit) {
      const edit = { ...parsed.data.edit };
      if (edit.evidence_references) edit.evidence_references = await r.store.ownedEvidence(r.owner, edit.evidence_references);
      const complaint = { ...recompute({ ...record.complaint, ...edit }), clarification_question: null, ready_for_review: true, processing_status: record.status };
      const u = await r.store.updateComplaint(r.owner, r.id, complaint, record.status, "edited");
      if (!u) return notFound();
      updated = u;
    }
    if (parsed.data.mark === "exported") {
      const status = updated.status === "saved" ? "exported" : updated.status;
      const u = await r.store.updateComplaint(r.owner, r.id, { ...updated.complaint, processing_status: status }, status, "exported", parsed.data.export_format ? { format: parsed.data.export_format } : undefined);
      if (!u) return notFound();
      updated = u;
    }
    return NextResponse.json({ record: updated });
  } catch (err) {
    return failed("update", err);
  }
}

export async function DELETE(req: Request, ctx: Ctx) {
  if (!sameOrigin(req)) return apiError(403, "forbidden", "Cross-site request blocked.");
  const r = await resolve(ctx);
  if ("error" in r) return r.error;
  try {
    const record = await r.store.getComplaint(r.owner, r.id);
    if (!record) return notFound();
    // Deleting a complaint also deletes the photos attached to it.
    for (const ev of record.complaint.evidence_references) await r.store.deleteEvidence(r.owner, ev);
    await r.store.deleteComplaint(r.owner, r.id);
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    return failed("delete", err);
  }
}
