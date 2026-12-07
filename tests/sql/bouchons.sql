-- Bouchons minimaux de l'environnement Supabase (rôles, auth.jwt, storage, publication)
-- pour rejouer supabase/schema.sql sur un PostgreSQL nu. Tests uniquement.
do $$ begin create role anon; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
create schema if not exists auth;
create schema if not exists storage;
create or replace function auth.jwt() returns jsonb language sql stable as
  $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
grant usage on schema auth to anon, authenticated;
grant execute on function auth.jwt() to anon, authenticated;
create table if not exists storage.buckets (id text primary key, name text, public bool, file_size_limit bigint, allowed_mime_types text[]);
create table if not exists storage.objects (id serial primary key, bucket_id text);
do $$ begin create publication supabase_realtime; exception when duplicate_object then null; end $$;
grant usage on schema public to anon, authenticated;
