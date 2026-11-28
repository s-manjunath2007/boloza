import { NextResponse } from "next/server";

/** Uniform JSON error responses. Messages are safe for users; details never include secrets or input. */
export function apiError(status: number, code: string, message: string, headers?: Record<string, string>) {
  return NextResponse.json({ error: { code, message } }, { status, headers });
}

export const storageUnavailable = () =>
  apiError(503, "storage_unavailable", "Saving is not available on this server yet. You can still download or copy your complaint.");

/** Maps a backend failure to a safe response. */
export function backendError(reason: "no_identity" | "unavailable" | "identity_unavailable") {
  if (reason === "no_identity") return apiError(401, "no_identity", "Nothing saved from this browser yet.");
  if (reason === "identity_unavailable")
    return apiError(503, "identity_unavailable", "Saving is temporarily unavailable. You can still download or copy your complaint.");
  return storageUnavailable();
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Reject cross-site state-changing requests (defence in depth on top of SameSite cookies). */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true; // same-origin fetches from older browsers / server-to-server tests
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
