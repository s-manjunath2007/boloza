import type { PoolConfig } from "pg";

/**
 * Builds pg connection settings from DATABASE_URL.
 *
 * node-postgres lets `sslmode=` in the URL override the `ssl` option we pass, and newer versions
 * treat `sslmode=require` as full certificate verification — which fails against Supabase's
 * pooler, whose chain is signed by Supabase's own CA. So we read sslmode ourselves, remove it
 * from the URL, and set `ssl` explicitly:
 *  - disable                 → no TLS (local Docker Postgres)
 *  - verify-ca / verify-full → TLS with certificate verification (supply PGSSLROOTCERT / system CA)
 *  - require / prefer, or a Supabase host → TLS, encrypted, without chain verification
 */
export function pgConfig(databaseUrl: string, env: Record<string, string | undefined> = process.env): PoolConfig {
  const url = new URL(databaseUrl);
  const mode = url.searchParams.get("sslmode")?.toLowerCase() ?? null;
  url.searchParams.delete("sslmode");
  const supabase = /(^|\.)supabase\.(co|com)$/.test(url.hostname);

  let ssl: PoolConfig["ssl"];
  if (mode === "disable") ssl = false;
  else if (mode === "verify-ca" || mode === "verify-full") ssl = { rejectUnauthorized: true };
  else if (mode === "require" || mode === "prefer" || mode === "no-verify" || supabase) ssl = { rejectUnauthorized: false };
  else ssl = undefined;

  // On serverless platforms each function instance holds its own pool, so keep it to one
  // connection and rely on the database's pooler (Supabase: transaction pooler, port 6543).
  const serverless = Boolean(env.VERCEL || env.AWS_LAMBDA_FUNCTION_NAME);
  return {
    connectionString: url.toString(),
    ssl,
    max: serverless ? 1 : 5,
    idleTimeoutMillis: serverless ? 5_000 : 30_000,
    connectionTimeoutMillis: 10_000,
  };
}
