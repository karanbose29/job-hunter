-- Hunt Agent groundwork: a private forwarding address and a monthly run count per account, the
-- candidate's own AI keys stored encrypted in Supabase Vault, and where each job or application
-- came from. No scraping and no AI calls are added here; this is schema only.
--
-- Names in this project: the one-row-per-user table is `accounts` (there is no `profiles`),
-- matched postings live in `found_jobs`, and reusable answers in `saved_answers`.
--
-- Safe to run twice: every step checks before it adds.

------------------------------------------------------------------------------------------
-- 1. Forwarding alias and monthly agent quota on accounts
------------------------------------------------------------------------------------------

-- A new alias: "jh_" and 10 random hex characters (40 bits). The first 10 hex characters of a
-- version-4 UUID are all random. Retries on the rare clash, so the unique index never fires on
-- sign-up.
create or replace function public.new_inbound_alias() returns text
language plpgsql volatile security definer set search_path = public as $$
declare a text;
begin
  loop
    a := 'jh_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);
    exit when not exists (select 1 from public.accounts where inbound_alias = a);
  end loop;
  return a;
end $$;
revoke all on function public.new_inbound_alias() from public, anon, authenticated;

alter table public.accounts
  add column if not exists inbound_alias text,
  add column if not exists monthly_agent_runs integer not null default 0,
  add column if not exists quota_period_start timestamptz not null default date_trunc('month', now());

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'accounts_inbound_alias_format') then
    alter table public.accounts add constraint accounts_inbound_alias_format
      check (inbound_alias ~ '^[a-z0-9_-]{6,32}$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'accounts_monthly_agent_runs_nonneg') then
    alter table public.accounts add constraint accounts_monthly_agent_runs_nonneg
      check (monthly_agent_runs >= 0);
  end if;
end $$;

create unique index if not exists accounts_inbound_alias_key on public.accounts (inbound_alias);

-- Existing accounts get an alias, one row at a time so each sees the ones given before it.
-- The freeze trigger is bypassed for this one backfill so accounts mid-deletion do not block it.
do $$
declare r record;
begin
  perform set_config('app.deleting_account', 'on', true);
  for r in select user_id from public.accounts where inbound_alias is null loop
    update public.accounts set inbound_alias = public.new_inbound_alias() where user_id = r.user_id;
  end loop;
  perform set_config('app.deleting_account', '', true);
end $$;

-- New accounts (made by handle_new_user() on sign-up) get one from the default.
alter table public.accounts alter column inbound_alias set default public.new_inbound_alias();
alter table public.accounts alter column inbound_alias set not null;

-- Candidates already read their own accounts row (owner_select) and cannot write it, so the
-- alias and the run count are visible to them and changeable only by server-side functions.

------------------------------------------------------------------------------------------
-- 2. The candidate's own AI keys, encrypted in Supabase Vault
------------------------------------------------------------------------------------------

-- Vault ships with every Supabase project as "supabase_vault" (schema vault). It encrypts
-- secrets itself; nothing here touches pgsodium directly.
create extension if not exists supabase_vault with schema vault;

create table if not exists public.user_ai_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  provider text not null check (provider in ('gemini', 'openai', 'anthropic', 'openrouter')),
  vault_secret_id uuid not null unique,      -- vault.secrets.id holding the key
  key_hint text not null check (length(key_hint) between 1 and 12),  -- e.g. "...a9f2"
  default_model text not null check (length(default_model) between 1 and 120),
  is_valid boolean not null default true,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, provider)
);

alter table public.user_ai_connections enable row level security;
alter table public.user_ai_connections force row level security;

-- Candidates can see and remove their own connections. They cannot insert or update rows
-- directly: a hand-written row could point vault_secret_id at someone else's secret. Adding or
-- changing a key goes through upsert_user_ai_connection(), which creates the secret itself.
drop policy if exists owner_select on public.user_ai_connections;
drop policy if exists owner_delete on public.user_ai_connections;
create policy owner_select on public.user_ai_connections for select to authenticated
  using (user_id = (select auth.uid()));
create policy owner_delete on public.user_ai_connections for delete to authenticated
  using (user_id = (select auth.uid()));

-- The default privileges from 20261211120000 would give authenticated all four; narrow them.
revoke all on public.user_ai_connections from public, anon, authenticated;
grant select, delete on public.user_ai_connections to authenticated;
grant select on public.user_ai_connections to service_role;

drop trigger if exists user_ai_connections_touch on public.user_ai_connections;
create trigger user_ai_connections_touch before update on public.user_ai_connections
  for each row execute function public.touch_updated_at();

drop trigger if exists zz_refuse_while_deleting on public.user_ai_connections;
create trigger zz_refuse_while_deleting before insert or update on public.user_ai_connections
  for each row execute function public.refuse_while_deleting();

-- Whenever a connection row goes, by the candidate, by delete_user_ai_connection() or by the
-- account-deletion cascade from auth.users, its Vault secret goes with it.
create or replace function public.purge_ai_connection_secret() returns trigger
language plpgsql security definer set search_path = public, vault as $$
begin
  delete from vault.secrets where id = old.vault_secret_id;
  return old;
end $$;
revoke all on function public.purge_ai_connection_secret() from public, anon, authenticated;

drop trigger if exists user_ai_connections_purge_secret on public.user_ai_connections;
create trigger user_ai_connections_purge_secret after delete on public.user_ai_connections
  for each row execute function public.purge_ai_connection_secret();

-- Add or replace the signed-in candidate's key for one provider. Returns the stored metadata,
-- never the key. A new key is marked valid and unverified until the server tries it.
create or replace function public.upsert_user_ai_connection(
  p_provider text, p_api_key text, p_key_hint text, p_default_model text
) returns jsonb
language plpgsql security definer set search_path = public, vault as $$
declare
  uid uuid := auth.uid();
  existing public.user_ai_connections;
  secret uuid;
  r public.user_ai_connections;
begin
  if uid is null then raise exception 'not signed in'; end if;
  if p_provider is null or p_provider not in ('gemini', 'openai', 'anthropic', 'openrouter') then
    raise exception 'unknown provider';
  end if;
  if p_api_key is null or length(btrim(p_api_key)) < 8 or length(p_api_key) > 500 then
    raise exception 'key looks wrong';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('ai_key:' || uid::text || ':' || p_provider, 0));
  select * into existing from public.user_ai_connections where user_id = uid and provider = p_provider;

  -- Secret names must be unique in Vault; the connection is identified by user and provider.
  if existing.id is null then
    secret := vault.create_secret(btrim(p_api_key), 'ai_key:' || uid::text || ':' || p_provider,
                                  'Job Hunter: candidate''s own AI key');
    insert into public.user_ai_connections (user_id, provider, vault_secret_id, key_hint, default_model)
      values (uid, p_provider, secret, p_key_hint, p_default_model)
      returning * into r;
  else
    perform vault.update_secret(existing.vault_secret_id, btrim(p_api_key));
    update public.user_ai_connections
      set key_hint = p_key_hint, default_model = p_default_model, is_valid = true, verified_at = null
      where id = existing.id
      returning * into r;
  end if;

  return jsonb_build_object('id', r.id, 'provider', r.provider, 'key_hint', r.key_hint,
    'default_model', r.default_model, 'is_valid', r.is_valid, 'verified_at', r.verified_at,
    'created_at', r.created_at, 'updated_at', r.updated_at);
end $$;
revoke all on function public.upsert_user_ai_connection(text, text, text, text) from public, anon;
grant execute on function public.upsert_user_ai_connection(text, text, text, text) to authenticated;

-- Remove the signed-in candidate's key for one provider. The trigger above removes the secret.
create or replace function public.delete_user_ai_connection(p_provider text) returns boolean
language plpgsql security definer set search_path = public, vault as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not signed in'; end if;
  delete from public.user_ai_connections where user_id = uid and provider = p_provider;
  return found;
end $$;
revoke all on function public.delete_user_ai_connection(text) from public, anon;
grant execute on function public.delete_user_ai_connection(text) to authenticated;

-- The decrypted key, for server-side agent runs only. Like the scheduled jobs, the server calls
-- this with the public key and the cron secret (checked against alert_cron_keys by
-- alert_cron_ok), so production needs no service-role key. Without the right secret it refuses
-- before reading Vault. Signed-in browser sessions cannot call it at all.
drop function if exists public.get_user_ai_secret(uuid, text);
create or replace function public.get_user_ai_secret(p_secret text, p_user_id uuid, p_provider text) returns text
language plpgsql stable security definer set search_path = public, vault as $$
declare k text;
begin
  if not public.alert_cron_ok(p_secret) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  select d.decrypted_secret into k
    from public.user_ai_connections c
    join vault.decrypted_secrets d on d.id = c.vault_secret_id
    where c.user_id = p_user_id and c.provider = p_provider;
  return k;
end $$;
revoke all on function public.get_user_ai_secret(text, uuid, text) from public, authenticated;
grant execute on function public.get_user_ai_secret(text, uuid, text) to anon;

------------------------------------------------------------------------------------------
-- 3. Where a job came from, and how sure an answer is
------------------------------------------------------------------------------------------

-- found_jobs: catalog, a forwarded alert email, a browser clip, or a board the candidate added.
-- The existing writers (record_source_fetch, deliver_catalog_jobs) do not name a label, so the
-- default is 'manual' and a trigger labels catalog rows; a check keeps the label and
-- from_catalog in agreement. Existing rows are labelled from from_catalog.
alter table public.found_jobs
  add column if not exists source_type text not null default 'manual',
  add column if not exists inbound_message_id text;
alter table public.found_jobs alter column source_type set default 'manual';

create or replace function public.label_found_job_source() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.from_catalog then
    new.source_type := 'catalog';
  elsif new.source_type = 'catalog' then
    new.source_type := 'manual';
  end if;
  return new;
end $$;
drop trigger if exists found_jobs_label_source on public.found_jobs;
create trigger found_jobs_label_source before insert or update of from_catalog, source_type on public.found_jobs
  for each row execute function public.label_found_job_source();

do $$
begin
  perform set_config('app.deleting_account', 'on', true);
  update public.found_jobs set source_type = case when from_catalog then 'catalog' else 'manual' end
    where (source_type = 'catalog') <> from_catalog;
  perform set_config('app.deleting_account', '', true);
  if not exists (select 1 from pg_constraint where conname = 'found_jobs_source_type_check') then
    alter table public.found_jobs add constraint found_jobs_source_type_check
      check (source_type in ('catalog', 'inbound_email', 'extension_clip', 'manual'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'found_jobs_catalog_label') then
    alter table public.found_jobs add constraint found_jobs_catalog_label
      check ((source_type = 'catalog') = from_catalog);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'found_jobs_inbound_message_id_len') then
    alter table public.found_jobs add constraint found_jobs_inbound_message_id_len
      check (length(inbound_message_id) between 1 and 300);
  end if;
end $$;
-- One alert email lists many jobs, so the guard is per job within a message: processing the
-- same forwarded email twice cannot add the same posting twice.
create unique index if not exists found_jobs_one_per_inbound_message
  on public.found_jobs (user_id, inbound_message_id, external_id) where inbound_message_id is not null;

-- applications: existing cards came from a pasted job or a saved posting. Default 'manual'
-- (what add_job() makes); cards saved from the catalog are labelled 'catalog'.
alter table public.applications
  add column if not exists source_type text not null default 'manual',
  add column if not exists inbound_message_id text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'applications_source_type_check') then
    perform set_config('app.deleting_account', 'on', true);
    update public.applications a set source_type = 'catalog'
      from public.found_jobs f
      where f.saved_job_id = a.job_id and f.user_id = a.user_id and f.from_catalog;
    perform set_config('app.deleting_account', '', true);
    alter table public.applications add constraint applications_source_type_check
      check (source_type in ('catalog', 'inbound_email', 'extension_clip', 'manual'));
    alter table public.applications add constraint applications_inbound_message_id_len
      check (length(inbound_message_id) between 1 and 300);
  end if;
end $$;
-- A forwarded application email (e.g. "thanks for applying") makes at most one card.
create unique index if not exists applications_one_per_inbound_message
  on public.applications (user_id, inbound_message_id) where inbound_message_id is not null;

-- saved_answers: 'verified' is the candidate's own answer; 'inferred' was drafted by the agent
-- and must be reviewed by the candidate before any submission uses it.
alter table public.saved_answers
  add column if not exists confidence text not null default 'verified';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'saved_answers_confidence_check') then
    alter table public.saved_answers add constraint saved_answers_confidence_check
      check (confidence in ('verified', 'inferred'));
  end if;
end $$;
