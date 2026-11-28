-- Minimal stand-ins for hosted Supabase's roles and auth/storage schemas, for local tests only.
-- Mirrors the ownership model that matters: `auth` and `storage` belong to internal admin roles,
-- and migrations run as `postgres_sim`, a NON-superuser like the Dashboard SQL Editor's role.

create role anon nologin;
create role authenticated nologin;
create role supabase_auth_admin nologin;
create role supabase_storage_admin nologin;
create role postgres_sim nologin nosuperuser;

-- auth (owned by the auth admin)
create schema auth authorization supabase_auth_admin;
create table auth.users (id uuid primary key);
alter table auth.users owner to supabase_auth_admin;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
alter function auth.uid() owner to supabase_auth_admin;
grant usage on schema auth to postgres_sim, anon, authenticated;
grant references, select on auth.users to postgres_sim;      -- lets user tables reference auth.users
grant execute on function auth.uid() to postgres_sim, anon, authenticated;

-- storage (owned by the storage admin; RLS on objects)
create schema storage authorization supabase_storage_admin;
create table storage.buckets (id text primary key, name text not null, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text not null, owner uuid);
alter table storage.buckets owner to supabase_storage_admin;
alter table storage.objects owner to supabase_storage_admin;
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
alter function storage.foldername(text) owner to supabase_storage_admin;
grant usage on schema storage to postgres_sim, anon, authenticated;
grant all on storage.objects to anon, authenticated;          -- access is decided by RLS policies
grant select on storage.buckets to postgres_sim, anon, authenticated;

-- public: postgres_sim creates and owns app tables; Supabase exposes new tables to the API roles by default.
grant usage, create on schema public to postgres_sim;
grant usage on schema public to anon, authenticated;
alter default privileges for role postgres_sim in schema public grant all on tables to anon, authenticated;
alter default privileges for role postgres_sim in schema public grant all on sequences to anon, authenticated;
