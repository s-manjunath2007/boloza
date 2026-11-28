import { NextResponse } from "next/server";
import { createHash, randomUUID } from "node:crypto";
import { apiError, backendError, sameOrigin } from "@/lib/api";
import { getBackend } from "@/lib/backend";
import { imageSize, MAX_IMAGE_BYTES, sniffImage } from "@/lib/images";
import { limitRequest } from "@/lib/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Total photos one visitor may keep, across all complaints (abuse guard). */
const MAX_STORED_PER_VISITOR = 60;

/**
 * Upload one photo. The browser re-encodes photos before upload (which also strips EXIF/GPS
 * metadata); the server still verifies the real file type by magic bytes and enforces size limits.
 * Photos are private to the uploader and served only through /api/evidence/[id].
 */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return apiError(403, "forbidden", "Cross-site request blocked.");
  const len = Number(req.headers.get("content-length") || 0);
  if (len > MAX_IMAGE_BYTES + 64 * 1024) return apiError(413, "file_too_large", "Photos must be under 5 MB.");

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return apiError(400, "invalid_request", "Expected a photo upload.");
  }
  const file = form.get("file");
  if (!(file instanceof Blob) || file.size === 0) return apiError(400, "no_file", "No photo was received.");
  if (file.size > MAX_IMAGE_BYTES) return apiError(413, "file_too_large", "Photos must be under 5 MB.");
  const bytes = Buffer.from(await file.arrayBuffer());
  const mime = sniffImage(bytes);
  if (!mime) return apiError(415, "unsupported_type", "Only JPEG, PNG or WebP photos are accepted.");

  const b = await getBackend({ create: true });
  if (!b.ok) return backendError(b.reason);
  const rl = limitRequest(req, "upload", b.owner, 20);
  if (!rl.ok) return apiError(429, "rate_limited", "Too many uploads. Please wait a moment.", { "Retry-After": String(rl.retryAfterSec) });

  try {
    if ((await b.store.countEvidence(b.owner)) >= MAX_STORED_PER_VISITOR) {
      return apiError(409, "evidence_limit", "You've reached the photo limit. Delete old complaints to add more.");
    }
    const dims = imageSize(bytes, mime);
    const meta = {
      id: randomUUID(),
      owner_id: b.owner,
      mime,
      size: bytes.length,
      // 0 or absurd values mean "couldn't read" — store unknown rather than a wrong number.
      width: dims && dims.width > 0 && dims.width <= 20000 ? dims.width : null,
      height: dims && dims.height > 0 && dims.height <= 20000 ? dims.height : null,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      created_at: new Date().toISOString(),
    };
    await b.store.putEvidence(meta, bytes);
    return NextResponse.json({ evidence: { id: meta.id, mime, size: meta.size, width: meta.width, height: meta.height } }, { status: 201 });
  } catch (err) {
    console.error("[evidence] upload failed", (err as Error).message);
    return apiError(500, "upload_failed", "Upload failed. Please try again.");
  }
}
