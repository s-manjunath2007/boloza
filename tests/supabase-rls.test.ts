/**
 * Supabase migration + Row Level Security tests.
 *
 * Runs supabase/migrations/*.sql on PGlite (real Postgres 17, in-process) with stand-ins for
 * Supabase's auth/storage schemas and anon/authenticated roles (tests/fixtures), then attacks it
 * from two anonymous users and from an unauthenticated client.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const MIGRATION = readFileSync("supabase/migrations/20261128120000_boloza_init.sql", "utf8");
const STUBS = readFileSync("tests/fixtures/supabase-stubs.sql", "utf8");

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const CA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const SHA = "a".repeat(64);
const doc = (id: string) => JSON.stringify({ complaint_id: id, title: "t" });

let db: PGlite;

async function as(role: "authenticated" | "anon", sub: string | null, sql: string, params: unknown[] = []) {
  await db.exec("reset role");
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [sub ?? ""]);
  await db.exec(`set role ${role}`);
  try {
    return await db.query(sql, params);
  } finally {
    await db.exec("reset role");
  }
}

/** Denied means: an error, or no rows affected/visible. */
async function expectDenied(p: Promise<{ rows: unknown[]; affectedRows?: number }>) {
  const r = await p.catch((e: Error) => e);
  if (r instanceof Error) return;
  expect(r.affectedRows ?? r.rows.length).toBe(0);
}

beforeAll(async () => {
  db = await PGlite.create();
  await db.exec(STUBS);
  await db.exec(`insert into auth.users values ('${A}'), ('${B}')`);
  await db.exec(MIGRATION);
  await db.exec(MIGRATION); // must be safe to run twice
  await as("authenticated", A, `insert into public.complaints (id, status, data) values ($1,'saved',$2)`, [CA, doc(CA)]);
  await as("authenticated", B, `insert into public.complaints (id, status, data) values ($1,'saved',$2)`, [CB, doc(CB)]);
}, 60000);

describe("migration", () => {
  it("is idempotent and creates a private, limited bucket", async () => {
    const r = await db.query<{ public: boolean; file_size_limit: number; allowed_mime_types: string[] }>(`select public, file_size_limit, allowed_mime_types from storage.buckets where id='evidence'`);
    expect(r.rows[0]).toMatchObject({ public: false, file_size_limit: 5242880 });
    expect(r.rows[0].allowed_mime_types).toEqual(["image/jpeg", "image/png", "image/webp"]);
  });
  it("enables RLS on every Boloza table", async () => {
    const r = await db.query<{ relname: string; relrowsecurity: boolean }>(`select relname, relrowsecurity from pg_class where relname in ('complaints','complaint_events','complaint_evidence')`);
    expect(r.rows).toHaveLength(3);
    for (const row of r.rows) expect(row.relrowsecurity).toBe(true);
  });
  it("keeps updated_at server-controlled", async () => {
    await as("authenticated", A, `update public.complaints set updated_at='2000-01-01' where id=$1`, [CA]);
    const r = await db.query<{ y: number }>(`select extract(year from updated_at)::int y from public.complaints where id=$1`, [CA]);
    expect(r.rows[0].y).toBeGreaterThan(2000);
  });
});

describe("complaints isolation", () => {
  it("each visitor sees only their own complaints", async () => {
    const r = await as("authenticated", A, `select id from public.complaints`);
    expect(r.rows).toEqual([{ id: CA }]);
  });
  it("blocks reading, editing or deleting another visitor's complaint", async () => {
    await expectDenied(as("authenticated", B, `select * from public.complaints where id=$1`, [CA]));
    await expectDenied(as("authenticated", B, `update public.complaints set category='x' where id=$1`, [CA]));
    await expectDenied(as("authenticated", B, `delete from public.complaints where id=$1`, [CA]));
  });
  it("blocks creating a complaint for someone else or giving one away", async () => {
    const id = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    await expectDenied(as("authenticated", B, `insert into public.complaints (id, owner_id, status, data) values ($1,$2,'saved',$3)`, [id, A, doc(id)]));
    await expectDenied(as("authenticated", A, `update public.complaints set owner_id=$2 where id=$1`, [CA, B]));
  });
  it("never lets a visitor mark a complaint as externally submitted", async () => {
    await expectDenied(as("authenticated", A, `update public.complaints set status='submitted_externally' where id=$1`, [CA]));
    const id = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    await expectDenied(as("authenticated", A, `insert into public.complaints (id, status, data) values ($1,'submission_failed',$2)`, [id, doc(id)]));
  });
  it("requires the stored document to match its row", async () => {
    const id = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    await expectDenied(as("authenticated", A, `insert into public.complaints (id, status, data) values ($1,'saved',$2)`, [id, doc(CA)]));
  });
});

describe("activity history", () => {
  it("is append-only and limited to own complaints", async () => {
    await as("authenticated", A, `insert into public.complaint_events (complaint_id, type) values ($1,'saved')`, [CA]);
    await expectDenied(as("authenticated", A, `insert into public.complaint_events (complaint_id, type) values ($1,'saved')`, [CB]));
    await expectDenied(as("authenticated", A, `update public.complaint_events set type='edited'`));
    await expectDenied(as("authenticated", A, `delete from public.complaint_events`));
    await expectDenied(as("authenticated", B, `select * from public.complaint_events where complaint_id=$1`, [CA]));
  });
});

describe("photos", () => {
  it("metadata stays in the owner's folder and links only to own complaints", async () => {
    await as("authenticated", A, `insert into public.complaint_evidence (id, storage_path, mime, size, sha256) values (gen_random_uuid(), $1, 'image/jpeg', 100, $2)`, [`${A}/p1.jpg`, SHA]);
    await expectDenied(as("authenticated", A, `insert into public.complaint_evidence (id, storage_path, mime, size, sha256) values (gen_random_uuid(), $1, 'image/jpeg', 100, $2)`, [`${B}/p2.jpg`, SHA]));
    await expectDenied(as("authenticated", A, `insert into public.complaint_evidence (id, complaint_id, storage_path, mime, size, sha256) values (gen_random_uuid(), $1, $2, 'image/jpeg', 100, $3)`, [CB, `${A}/p3.jpg`, SHA]));
    await expectDenied(as("authenticated", B, `select * from public.complaint_evidence`));
  });
  it("files are private to their owner and can't be overwritten", async () => {
    await as("authenticated", A, `insert into storage.objects (bucket_id, name, owner) values ('evidence', $1, $2)`, [`${A}/p1.jpg`, A]);
    await expectDenied(as("authenticated", A, `insert into storage.objects (bucket_id, name) values ('evidence', $1)`, [`${B}/x.jpg`]));
    await expectDenied(as("authenticated", B, `select * from storage.objects where name like $1`, [`${A}/%`]));
    await expectDenied(as("authenticated", B, `delete from storage.objects where name like $1`, [`${A}/%`]));
    await expectDenied(as("authenticated", A, `update storage.objects set name=$1 where name=$2`, [`${A}/moved.jpg`, `${A}/p1.jpg`]));
  });
});

describe("no session (anon)", () => {
  it("gets nothing", async () => {
    await expectDenied(as("anon", null, `select * from public.complaints`));
    await expectDenied(as("anon", null, `select * from public.complaint_evidence`));
    await expectDenied(as("anon", null, `select * from storage.objects`));
    const id = "ffffffff-ffff-4fff-8fff-ffffffffffff";
    await expectDenied(as("anon", null, `insert into public.complaints (id, status, data) values ($1,'saved',$2)`, [id, doc(id)]));
  });
});

describe("deletion", () => {
  it("removing a complaint removes its history and unlinks its photos", async () => {
    await as("authenticated", A, `update public.complaint_evidence set complaint_id=$1`, [CA]);
    await as("authenticated", A, `delete from public.complaints where id=$1`, [CA]);
    const ev = await db.query<{ n: number }>(`select count(*)::int n from public.complaint_events where complaint_id=$1`, [CA]);
    const ph = await db.query<{ n: number }>(`select count(*)::int n from public.complaint_evidence where complaint_id is not null`);
    expect(ev.rows[0].n).toBe(0);
    expect(ph.rows[0].n).toBe(0);
  });
});
