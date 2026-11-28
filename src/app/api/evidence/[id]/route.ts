import { NextResponse } from "next/server";
import { apiError, backendError, sameOrigin, UUID_RE } from "@/lib/api";
import { getBackend } from "@/lib/backend";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };
const notFound = () => apiError(404, "not_found", "Photo not found.");

async function resolve(ctx: Ctx) {
  const { id } = await ctx.params;
  if (!UUID_RE.test(id)) return { error: notFound() } as const;
  const b = await getBackend({ create: false });
  if (!b.ok) return { error: b.reason === "no_identity" ? notFound() : backendError(b.reason) } as const;
  return { id, store: b.store, owner: b.owner } as const;
}

export async function GET(_req: Request, ctx: Ctx) {
  const r = await resolve(ctx);
  if ("error" in r) return r.error;
  try {
    const found = await r.store.getEvidence(r.owner, r.id);
    if (!found) return notFound();
    return new NextResponse(new Uint8Array(found.bytes), {
      headers: {
        "Content-Type": found.meta.mime,
        "Content-Length": String(found.bytes.length),
        "Cache-Control": "private, max-age=3600",
        "Content-Security-Policy": "default-src 'none'",
        "Content-Disposition": "inline",
      },
    });
  } catch (err) {
    console.error("[evidence] read failed", (err as Error).message);
    return apiError(500, "load_failed", "Couldn't load the photo.");
  }
}

export async function DELETE(req: Request, ctx: Ctx) {
  if (!sameOrigin(req)) return apiError(403, "forbidden", "Cross-site request blocked.");
  const r = await resolve(ctx);
  if ("error" in r) return r.error;
  try {
    return (await r.store.deleteEvidence(r.owner, r.id)) ? new NextResponse(null, { status: 204 }) : notFound();
  } catch (err) {
    console.error("[evidence] delete failed", (err as Error).message);
    return apiError(500, "delete_failed", "Couldn't delete the photo.");
  }
}
