-- Hunt Agent step 3: job alerts the candidate forwards to their own address
-- (<inbound_alias>@inbound.job-hunter.tech). The webhook has only the public key and the cron
-- secret, like the scheduled jobs, so everything it writes goes through the functions below.
-- Links are only stored, never fetched: nothing here reads LinkedIn, Naukri or any job site.
-- Safe to run twice.

------------------------------------------------------------------------------------------
-- 1. found_jobs rows from forwarded emails
------------------------------------------------------------------------------------------

-- A row came from a followed board (source_id), the catalog (from_catalog), or now a forwarded
-- email (source_type 'inbound_email', no board, and the email it came from).
alter table public.found_jobs drop constraint if exists found_jobs_one_origin;
alter table public.found_jobs add constraint found_jobs_one_origin check (
  case
    when from_catalog then source_id is null
    when source_type = 'inbound_email' then source_id is null and inbound_message_id is not null
    else source_id is not null
  end
);

-- The same job arriving in several alert emails is kept once (external_id is the portal's own
-- job id, e.g. "linkedin:1234567890").
create unique index if not exists found_jobs_one_per_emailed_job
  on public.found_jobs (user_id, external_id) where source_type = 'inbound_email';

------------------------------------------------------------------------------------------
-- 2. Gmail forwarding confirmation codes
------------------------------------------------------------------------------------------

-- When a candidate adds their address in Gmail's forwarding settings, Google emails a
-- confirmation code to it. We keep only the code and the confirmation link (never the email),
-- so Find jobs can show them. The link must be Google's own mail-settings address.
create table if not exists public.inbound_verifications (
  user_id uuid primary key references auth.users (id) on delete cascade,
  code text check (code ~ '^[0-9]{9}$'),
  confirm_url text check (length(confirm_url) <= 2000 and confirm_url ~ '^https://mail-settings\.google\.com/mail/'),
  received_at timestamptz not null default now(),
  check (code is not null or confirm_url is not null)
);
alter table public.inbound_verifications enable row level security;
drop policy if exists owner_select on public.inbound_verifications;
create policy owner_select on public.inbound_verifications for select to authenticated
  using (user_id = (select auth.uid()));
revoke all on public.inbound_verifications from public, anon, authenticated;
grant select on public.inbound_verifications to authenticated;
drop trigger if exists zz_refuse_while_deleting on public.inbound_verifications;
create trigger zz_refuse_while_deleting before insert or update on public.inbound_verifications
  for each row execute function public.refuse_while_deleting();

------------------------------------------------------------------------------------------
-- 3. Functions for the webhook (public key + cron secret only)
------------------------------------------------------------------------------------------

-- Who an alias belongs to, and their approved profile for matching. Null for an unknown alias
-- or an account being deleted.
create or replace function public.inbound_resolve(p_secret text, p_alias text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a public.accounts;
declare pv public.profile_versions;
begin
  if not public.alert_cron_ok(p_secret) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  select * into a from public.accounts where inbound_alias = lower(p_alias);
  if a.user_id is null or public.deletion_pending(a.user_id) then return null; end if;
  select * into pv from public.profile_versions
    where user_id = a.user_id and status = 'approved' order by version desc limit 1;
  return jsonb_build_object('user_id', a.user_id, 'profile_version', pv.id,
    'data', coalesce(pv.data, '{}'::jsonb), 'preferences', coalesce(pv.preferences, '{}'::jsonb));
end $$;
revoke all on function public.inbound_resolve(text, text) from public, authenticated;
grant execute on function public.inbound_resolve(text, text) to anon;

-- Keep the latest Gmail forwarding confirmation for a candidate.
create or replace function public.inbound_record_verification(p_secret text, p_user uuid, p_code text, p_url text)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.alert_cron_ok(p_secret) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  insert into public.inbound_verifications (user_id, code, confirm_url, received_at)
    values (p_user, nullif(p_code, ''), nullif(p_url, ''), now())
  on conflict (user_id) do update
    set code = excluded.code, confirm_url = excluded.confirm_url, received_at = now();
end $$;
revoke all on function public.inbound_record_verification(text, uuid, text, text) from public, authenticated;
grant execute on function public.inbound_record_verification(text, uuid, text, text) to anon;

-- Add the jobs from one forwarded email. Jobs already kept (from this or an earlier email) are
-- skipped. A match is stored only if it was computed against the candidate's current approved
-- profile; otherwise the page computes it on the next view. At most 100 jobs per email; unsaved
-- emailed jobs older than 60 days, or beyond the newest 500, are forgotten.
create or replace function public.inbound_record_jobs(p_secret text, p_user uuid, p_message_id text, p_profile_version uuid, p_items jsonb)
returns integer
language plpgsql security definer set search_path = public as $$
declare v_pv uuid;
declare v_added integer;
begin
  if not public.alert_cron_ok(p_secret) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if p_message_id is null or length(p_message_id) not between 1 and 300 then raise exception 'message id required'; end if;
  if jsonb_typeof(p_items) <> 'array' then raise exception 'items must be an array'; end if;
  if jsonb_array_length(p_items) > 100 then raise exception 'too many items'; end if;
  if public.deletion_pending(p_user) then return 0; end if;

  select id into v_pv from public.profile_versions
    where user_id = p_user and status = 'approved' order by version desc limit 1;
  if v_pv is distinct from p_profile_version then v_pv := null; end if;

  with ins as (
    insert into public.found_jobs (user_id, source_id, from_catalog, source_type, inbound_message_id, external_id,
        title, company, location, workplace, url, summary, match, match_level, match_profile_version)
      select p_user, null, false, 'inbound_email', p_message_id, i->>'external_id',
        i->>'title', i->>'company', nullif(i->>'location', ''), nullif(i->>'workplace', ''), i->>'url',
        coalesce(i->>'summary', ''),
        case when v_pv is not null then i->'match' end,
        case when v_pv is not null then i->>'match_level' end,
        v_pv
      from jsonb_array_elements(p_items) i
    on conflict do nothing
    returning 1
  )
  select count(*) into v_added from ins;

  delete from public.found_jobs where id in (
    select id from (
      select id, first_seen_at, row_number() over (order by first_seen_at desc, id) as n
      from public.found_jobs
      where user_id = p_user and source_type = 'inbound_email' and saved_job_id is null
    ) g where g.first_seen_at < now() - interval '60 days' or g.n > 500
  );
  return v_added;
end $$;
revoke all on function public.inbound_record_jobs(text, uuid, text, uuid, jsonb) from public, authenticated;
grant execute on function public.inbound_record_jobs(text, uuid, text, uuid, jsonb) to anon;

------------------------------------------------------------------------------------------
-- 4. A saved card remembers where its job came from
------------------------------------------------------------------------------------------
create or replace function public.save_found_job(p_found uuid, p_description text, p_location text, p_compensation text)
returns jsonb
language plpgsql security invoker set search_path = public as $$
declare uid uuid := auth.uid();
declare f public.found_jobs;
declare out jsonb;
begin
  if uid is null then raise exception 'not signed in'; end if;
  select * into f from public.found_jobs where id = p_found and user_id = uid;
  if f.id is null then raise exception 'found job not found'; end if;
  if f.saved_job_id is not null then
    select jsonb_build_object('job', to_jsonb(j), 'application', to_jsonb(a), 'created', false) into out
      from public.jobs j join public.applications a on a.job_id = j.id where j.id = f.saved_job_id;
    if out is not null then return out; end if;
  end if;
  out := public.add_job(f.title, f.company, coalesce(nullif(p_location, ''), f.location), f.url,
    coalesce(nullif(p_compensation, ''), f.compensation), coalesce(p_description, f.summary), f.id);
  perform public.link_found_job(f.id, (out->'job'->>'id')::uuid);
  if f.source_type in ('catalog', 'inbound_email') then
    update public.applications set source_type = f.source_type
      where id = (out->'application'->>'id')::uuid and user_id = uid;
    out := jsonb_set(out, '{application,source_type}', to_jsonb(f.source_type));
  end if;
  return out;
end $$;
revoke all on function public.save_found_job(uuid, text, text, text) from public, anon;
grant execute on function public.save_found_job(uuid, text, text, text) to authenticated;
