// Applies db/migrations/*.sql in order, once each. Usage: DATABASE_URL=... node scripts/migrate.mjs
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const url = process.env.DATABASE_URL;
if (!url) {
  console.log("[migrate] DATABASE_URL not set — using the file store, nothing to migrate.");
  process.exit(0);
}

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "db", "migrations");
// Same sslmode handling as src/lib/store/pgconfig.ts (pg would otherwise let sslmode override ssl).
const parsed = new URL(url);
const mode = parsed.searchParams.get("sslmode")?.toLowerCase() ?? null;
parsed.searchParams.delete("sslmode");
const supabase = /(^|\.)supabase\.(co|com)$/.test(parsed.hostname);
const ssl =
  mode === "disable" ? false
  : mode === "verify-ca" || mode === "verify-full" ? { rejectUnauthorized: true }
  : mode === "require" || mode === "prefer" || mode === "no-verify" || supabase ? { rejectUnauthorized: false }
  : undefined;
let client;

for (let attempt = 1; ; attempt++) {
  // A pg Client can't be reused after a failed connect, so make a fresh one each attempt.
  client = new pg.Client({ connectionString: parsed.toString(), ssl, connectionTimeoutMillis: 10000 });
  try {
    await client.connect();
    break;
  } catch (err) {
    await client.end().catch(() => undefined);
    if (attempt >= 15) throw err;
    console.log(`[migrate] database not ready (attempt ${attempt}), retrying…`);
    await new Promise((r) => setTimeout(r, 2000));
  }
}

await client.query("CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
const { rows } = await client.query("SELECT name FROM schema_migrations");
const applied = new Set(rows.map((r) => r.name));
const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();

for (const file of files) {
  if (applied.has(file)) continue;
  const sql = await readFile(path.join(dir, file), "utf8");
  await client.query("BEGIN");
  try {
    await client.query(sql);
    await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
    await client.query("COMMIT");
    console.log(`[migrate] applied ${file}`);
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(`[migrate] failed on ${file}`);
    throw err;
  }
}
await client.end();
console.log("[migrate] up to date.");
