import { afterEach, describe, expect, it, vi } from "vitest";

/** Storage selection must never fall back to the local file store on serverless hosts. */
async function load(env: Record<string, string | undefined>) {
  vi.resetModules();
  for (const k of ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "DATABASE_URL", "VERCEL", "GROQ_API_KEY", "SARVAM_API_KEY"]) vi.stubEnv(k, "");
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v ?? "");
  return import("@/lib/config");
}

afterEach(() => vi.unstubAllEnvs());

describe("storage mode", () => {
  it("uses Supabase when URL and publishable key are set", async () => {
    const c = await load({ NEXT_PUBLIC_SUPABASE_URL: "https://x.supabase.co", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test" });
    expect(c.storageMode()).toBe("supabase");
  });
  it("ignores a half-configured Supabase", async () => {
    const c = await load({ NEXT_PUBLIC_SUPABASE_URL: "https://x.supabase.co" });
    expect(c.storageMode()).toBe("file");
  });
  it("uses Postgres when only DATABASE_URL is set", async () => {
    const c = await load({ DATABASE_URL: "postgres://u:p@h/db" });
    expect(c.storageMode()).toBe("postgres");
  });
  it("never uses the file store on Vercel", async () => {
    const c = await load({ VERCEL: "1" });
    expect(c.storageMode()).toBe("unavailable");
    expect(c.publicStatus()).toMatchObject({ storage: "unavailable", ai: false, speech: false, demo: true });
  });
  it("uses the file store locally with nothing configured", async () => {
    const c = await load({});
    expect(c.storageMode()).toBe("file");
  });
  it("reports only booleans for provider keys", async () => {
    const c = await load({ GROQ_API_KEY: "gsk_test", SARVAM_API_KEY: "sk_test" });
    const s = c.publicStatus();
    expect(s).toMatchObject({ ai: true, speech: true, demo: false });
    expect(JSON.stringify(s)).not.toContain("test");
  });
});

describe("postgres connection settings", () => {
  it("honours sslmode and never passes it through to pg", async () => {
    const { pgConfig } = await import("@/lib/store/pgconfig");
    expect(pgConfig("postgres://u:p@localhost/db?sslmode=disable", {}).ssl).toBe(false);
    expect(pgConfig("postgres://u:p@h/db?sslmode=verify-full", {}).ssl).toEqual({ rejectUnauthorized: true });
    const supa = pgConfig("postgres://u:p@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres?sslmode=require", { VERCEL: "1" });
    expect(supa.ssl).toEqual({ rejectUnauthorized: false });
    expect(supa.connectionString).not.toContain("sslmode");
    expect(supa.max).toBe(1);
  });
});
