-- Boloza on Supabase — schema, Row Level Security and private evidence storage.
--
-- Identity: every visitor gets a Supabase *anonymous* user (Auth → Sign In / Providers →
-- "Allow anonymous sign-ins"). Anonymous users have the `authenticated` role. Rows are owned by
-- auth.uid(); RLS makes every table and the evidence bucket visible only to its owner. The app
-- talks to Supabase from server routes using the visitor's own session — no secret key.
--
-- Safe to run more than once: nothing is dropped or truncated; tables, indexes, policies and
-- the bucket are created only if missing.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.complaints (
  id          uuid primary key,
  owner_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  status      text not null check (status in ('draft','processing','needs_clarification','ready_for_review','saved','exported','submitted_externally','submission_failed')),
  category    text check (category is null or length(category) <= 40),
  urgency     text check (urgency in ('low','medium','high','critical')),
  data        jsonb not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  -- The stored document must describe this row, and stay a reasonable size.
  constraint complaints_data_matches_id check ((data->>'complaint_id') = id::text),
  constraint complaints_data_size check (pg_column_size(data) <= 65536)
);
create index if not exists complaints_owner_created_idx on public.complaints (owner_id, created_at desc);

create table if not exists public.complaint_events (
  id            bigint generated always as identity primary key,
  complaint_id  uuid not null references public.complaints (id) on delete cascade,
  owner_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  type          text not null check (type in ('saved','edited','exported','evidence_added','evidence_removed')),
  detail        jsonb check (detail is null or pg_column_size(detail) <= 2048),
  created_at    timestamptz not null default now()
);
create index if not exists complaint_events_complaint_idx on public.complaint_events (complaint_id, created_at);
create index if not exists complaint_events_owner_idx on public.complaint_events (owner_id);

create table if not exists public.complaint_evidence (
  id            uuid primary key,
  owner_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  complaint_id  uuid references public.complaints (id) on delete set null,
  storage_path  text not null unique,
  mime          text not null check (mime in ('image/jpeg','image/png','image/webp')),
  size          integer not null check (size > 0 and size <= 5242880),
  width         integer check (width is null or width between 1 and 20000),
  height        integer check (height is null or height between 1 and 20000),
  sha256        text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  created_at    timestamptz not null default now(),
  -- The object must live in the owner's own folder of the private bucket.
  constraint evidence_path_in_owner_folder check (storage_path like (owner_id::text || '/%'))
);
create index if not exists complaint_evidence_owner_idx on public.complaint_evidence (owner_id);
create index if not exists complaint_evidence_complaint_idx on public.complaint_evidence (complaint_id);

-- Keep updated_at honest regardless of what a client sends.
create or replace function public.boloza_touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'complaints_touch_updated_at' and tgrelid = 'public.complaints'::regclass) then
    create trigger complaints_touch_updated_at before update on public.complaints
      for each row execute function public.boloza_touch_updated_at();
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Privileges: nothing for anon; owners get only what the app needs
-- ---------------------------------------------------------------------------

revoke all on public.complaints, public.complaint_events, public.complaint_evidence from anon;
revoke all on public.complaints, public.complaint_events, public.complaint_evidence from authenticated;
grant select, insert, update, delete on public.complaints to authenticated;
grant select, insert on public.complaint_events to authenticated;          -- activity history is append-only
grant select, insert, update, delete on public.complaint_evidence to authenticated;
revoke all on function public.boloza_touch_updated_at() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Row Level Security: owners only
-- ---------------------------------------------------------------------------

alter table public.complaints enable row level security;
alter table public.complaint_events enable row level security;
alter table public.complaint_evidence enable row level security;

do $$
declare
  p record;
begin
  for p in
    select * from (values
      -- complaints. External-submission states can only be written by a trusted backend
      -- integration (none exists yet), never by a visitor's session.
      ('public', 'complaints', 'complaints: owner can read', $q$create policy "complaints: owner can read" on public.complaints for select to authenticated using (owner_id = (select auth.uid()))$q$),
      ('public', 'complaints', 'complaints: owner can insert', $q$create policy "complaints: owner can insert" on public.complaints for insert to authenticated with check (owner_id = (select auth.uid()) and status not in ('submitted_externally','submission_failed'))$q$),
      ('public', 'complaints', 'complaints: owner can update', $q$create policy "complaints: owner can update" on public.complaints for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()) and status not in ('submitted_externally','submission_failed'))$q$),
      ('public', 'complaints', 'complaints: owner can delete', $q$create policy "complaints: owner can delete" on public.complaints for delete to authenticated using (owner_id = (select auth.uid()))$q$),
      -- events: read and append own history, only for own complaints
      ('public', 'complaint_events', 'events: owner can read', $q$create policy "events: owner can read" on public.complaint_events for select to authenticated using (owner_id = (select auth.uid()))$q$),
      ('public', 'complaint_events', 'events: owner can insert', $q$create policy "events: owner can insert" on public.complaint_events for insert to authenticated with check (owner_id = (select auth.uid()) and exists (select 1 from public.complaints c where c.id = complaint_id and c.owner_id = (select auth.uid())))$q$),
      -- evidence metadata: own rows, linkable only to own complaints, path inside own folder
      ('public', 'complaint_evidence', 'evidence: owner can read', $q$create policy "evidence: owner can read" on public.complaint_evidence for select to authenticated using (owner_id = (select auth.uid()))$q$),
      ('public', 'complaint_evidence', 'evidence: owner can insert', $q$create policy "evidence: owner can insert" on public.complaint_evidence for insert to authenticated with check (owner_id = (select auth.uid()) and (complaint_id is null or exists (select 1 from public.complaints c where c.id = complaint_id and c.owner_id = (select auth.uid()))))$q$),
      ('public', 'complaint_evidence', 'evidence: owner can update', $q$create policy "evidence: owner can update" on public.complaint_evidence for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()) and (complaint_id is null or exists (select 1 from public.complaints c where c.id = complaint_id and c.owner_id = (select auth.uid()))))$q$),
      ('public', 'complaint_evidence', 'evidence: owner can delete', $q$create policy "evidence: owner can delete" on public.complaint_evidence for delete to authenticated using (owner_id = (select auth.uid()))$q$),
      -- storage: private bucket, <owner uuid>/<file>; no UPDATE policy, so objects can't be overwritten or moved
      ('storage', 'objects', 'boloza evidence: owner can read', $q$create policy "boloza evidence: owner can read" on storage.objects for select to authenticated using (bucket_id = 'evidence' and (storage.foldername(name))[1] = (select auth.uid())::text)$q$),
      ('storage', 'objects', 'boloza evidence: owner can upload', $q$create policy "boloza evidence: owner can upload" on storage.objects for insert to authenticated with check (bucket_id = 'evidence' and (storage.foldername(name))[1] = (select auth.uid())::text)$q$),
      ('storage', 'objects', 'boloza evidence: owner can delete', $q$create policy "boloza evidence: owner can delete" on storage.objects for delete to authenticated using (bucket_id = 'evidence' and (storage.foldername(name))[1] = (select auth.uid())::text)$q$)
    ) as t(schema_name, table_name, policy_name, ddl)
  loop
    if not exists (select 1 from pg_policies where schemaname = p.schema_name and tablename = p.table_name and policyname = p.policy_name) then
      execute p.ddl;
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Private evidence bucket (5 MB, images only). Created if missing; if it already exists it is
-- forced private with the same limits. No objects are touched.
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('evidence', 'evidence', false, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
