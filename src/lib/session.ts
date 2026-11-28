import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { cookies } from "next/headers";
import { config, isServerless } from "@/lib/config";

/**
 * Guest identity. Boloza does not require an account: each browser gets a random, HMAC-signed
 * guest id in an httpOnly cookie. Complaints and evidence are owned by that id, and every
 * storage query is scoped to it. No name, phone or email is collected.
 */
export const GUEST_COOKIE = "bz_guest";
const MAX_AGE = 60 * 60 * 24 * 365;

let cachedSecret: string | null = null;

/** Null when no stable secret can exist (serverless without SESSION_SECRET). */
function secret(): string | null {
  if (cachedSecret) return cachedSecret;
  if (config.sessionSecret) return (cachedSecret = config.sessionSecret);
  // Each serverless instance would generate a different secret and reject the others' cookies.
  if (isServerless()) {
    console.error("[session] SESSION_SECRET is not set; guest identity is disabled on this deployment.");
    return null;
  }
  // No SESSION_SECRET: persist a generated one next to the file store so guest ids survive restarts.
  const file = path.resolve(config.dataDir, ".session-secret");
  try {
    cachedSecret = readFileSync(file, "utf8").trim();
    if (cachedSecret.length >= 32) return cachedSecret;
  } catch {
    /* create below */
  }
  cachedSecret = randomBytes(32).toString("hex");
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, cachedSecret, { mode: 0o600 });
  } catch {
    console.warn("[session] SESSION_SECRET is not set and the data directory is not writable; guest ids reset on restart.");
  }
  return cachedSecret;
}

function sign(id: string): string | null {
  const key = secret();
  return key ? createHmac("sha256", key).update(id).digest("base64url") : null;
}

export function verifyGuestToken(token: string | undefined): string | null {
  if (!token) return null;
  const [id, sig] = token.split(".");
  if (!id || !sig || !/^[A-Za-z0-9_-]{32}$/.test(id)) return null;
  const signed = sign(id);
  if (!signed) return null;
  const expected = Buffer.from(signed);
  const given = Buffer.from(sig);
  return expected.length === given.length && timingSafeEqual(expected, given) ? id : null;
}

export function newGuestToken(): { id: string; token: string } | null {
  const id = randomBytes(24).toString("base64url");
  const signed = sign(id);
  return signed ? { id, token: `${id}.${signed}` } : null;
}

/** Returns the visitor's guest id, or null if they have never saved anything. */
export async function currentGuest(): Promise<string | null> {
  const jar = await cookies();
  return verifyGuestToken(jar.get(GUEST_COOKIE)?.value);
}

/** Returns the visitor's guest id, issuing a new signed cookie if needed. Route handlers only. */
export async function ensureGuest(): Promise<string | null> {
  const existing = await currentGuest();
  if (existing) return existing;
  const issued = newGuestToken();
  if (!issued) return null;
  const { id, token } = issued;
  const jar = await cookies();
  jar.set(GUEST_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production" && process.env.INSECURE_COOKIES !== "1",
    path: "/",
    maxAge: MAX_AGE,
  });
  return id;
}
