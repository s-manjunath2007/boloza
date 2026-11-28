/**
 * Fixed-window, in-memory rate limiter. Good enough for a single instance; on serverless each
 * instance keeps its own counters, so for high traffic put a shared limiter (e.g. Vercel Firewall
 * rate-limit rules or Redis) in front.
 */
const buckets = new Map<string, { count: number; resetAt: number }>();

export interface RateResult {
  ok: boolean;
  retryAfterSec: number;
}

export function rateLimit(key: string, limit: number, windowMs = 60_000, now = Date.now()): RateResult {
  const b = buckets.get(key);
  if (!b || b.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    if (buckets.size > 10_000) {
      for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k);
    }
    return { ok: true, retryAfterSec: 0 };
  }
  b.count++;
  return b.count <= limit ? { ok: true, retryAfterSec: 0 } : { ok: false, retryAfterSec: Math.ceil((b.resetAt - now) / 1000) };
}

/** Client IP as reported by the platform proxy (Vercel sets x-forwarded-for / x-real-ip). */
export function clientIp(req: Request): string {
  return req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
}

export function clientKey(req: Request, guest: string | null): string {
  return guest ?? clientIp(req);
}

/**
 * Limits by visitor AND by IP, so a client can't reset its budget by discarding its identity
 * cookie. The IP limit is looser to allow shared networks.
 */
export function limitRequest(req: Request, scope: string, owner: string | null, perMinute: number): RateResult {
  const byIp = rateLimit(`${scope}:ip:${clientIp(req)}`, perMinute * 3);
  if (!byIp.ok) return byIp;
  return owner ? rateLimit(`${scope}:owner:${owner}`, perMinute) : byIp;
}
