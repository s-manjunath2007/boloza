-- Boloza on Supabase — 2 of 2: private photo bucket and file access policies.
--
-- Run after 20261128120000_boloza_init.sql. Storage tables are owned by Supabase's internal
-- storage role, and the SQL Editor runs as `postgres`, which may not be allowed to change them
-- on every project. So each step here reports a refusal as a WARNING instead of aborting, and
-- the final row shows exactly what exists. If something is missing, use the Dashboard
-- fallback written next to each step — the result is identical.
--
-- Fails closed: Storage has RLS on by default, so until the policies exist nobody (including
-- the owner) can read or write files in this bucket.
-- Safe to run more than once; no objects are touched.

-- ---------------------------------------------------------------------------
-- 1. Private bucket "evidence" (5 MB, images only)
--    Dashboard fallback: Storage → New bucket → name "evidence", Public OFF,
--    file size limit 5 MB, allowed MIME types image/jpeg, image/png, image/webp.
-- ---------------------------------------------------------------------------

do $$
begin
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('evidence', 'evidence', false, 5242880, array['image/jpeg','image/png','image/webp'])
  on conflict (id) do update
    set public = false,
        file_size_limit = excluded.file_size_limit,
        allowed_mime_types = excluded.allowed_mime_types;
exception when insufficient_privilege then
  raise warning 'Boloza: could not create the "evidence" bucket from SQL (%). Create it in Dashboard → Storage (private, 5 MB, image/jpeg, image/png, image/webp).', sqlerrm;
end $$;

-- ---------------------------------------------------------------------------
-- 2. File policies: each visitor may read, upload and delete only inside their own folder
--    <auth.uid()>/<file>. No UPDATE policy, so files can't be overwritten or moved.
--    Dashboard fallback: Storage → Policies → "evidence" bucket → New policy → For full
--    customization, then use the definitions below (role: authenticated).
-- ---------------------------------------------------------------------------

do $$
declare
  p record;
begin
  for p in
    select * from (values
      ('boloza evidence: read own', $q$create policy "boloza evidence: read own" on storage.objects for select to authenticated using (bucket_id = 'evidence' and (storage.foldername(name))[1] = (select auth.uid())::text)$q$),
      ('boloza evidence: upload own', $q$create policy "boloza evidence: upload own" on storage.objects for insert to authenticated with check (bucket_id = 'evidence' and (storage.foldername(name))[1] = (select auth.uid())::text)$q$),
      ('boloza evidence: delete own', $q$create policy "boloza evidence: delete own" on storage.objects for delete to authenticated using (bucket_id = 'evidence' and (storage.foldername(name))[1] = (select auth.uid())::text)$q$)
    ) as t(policy_name, ddl)
  loop
    if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = p.policy_name) then
      begin
        execute p.ddl;
      exception when insufficient_privilege then
        raise warning 'Boloza: could not create storage policy "%" from SQL (%). Create it in Dashboard → Storage → Policies.', p.policy_name, sqlerrm;
      end;
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Verification — expected: bucket_exists = true, bucket_public = false,
-- size_limit = 5242880, storage_policies = 3
-- ---------------------------------------------------------------------------

select
  exists (select 1 from storage.buckets where id = 'evidence')              as bucket_exists,
  (select public from storage.buckets where id = 'evidence')                as bucket_public,
  (select file_size_limit from storage.buckets where id = 'evidence')       as size_limit,
  (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'boloza evidence:%') as storage_policies;
