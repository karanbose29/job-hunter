-- CV replay: each night the CV reader, with the learning rules in use, reads again the CVs candidates
-- uploaded and is compared with the profile each candidate approved from that CV. Only totals are
-- kept (cv_replay_runs), so an admin can see whether approved rules make the reader better. No AI.
--
-- - cv_replay_batch hands the nightly job (or Run now on /admin, from the server) one page of CVs:
--   the stored text and the first profile approved from it. It needs the cron secret, as the other
--   nightly jobs do, so no candidate or admin session can read anyone's CV through it. Accounts in
--   the bin or being deleted are left out.
-- - cv_replay_record keeps one row of totals. Nothing in it names or quotes anyone.
-- - Admins read the runs through admin_cv_replay_runs. Safe to run twice.

create table if not exists public.cv_replay_runs (
  id uuid primary key default gen_random_uuid(),
  run_source text not null check (run_source in ('nightly_cron', 'manual_admin')),
  parser_version text not null check (char_length(parser_version) between 1 and 40),
  active_rules_count integer not null default 0 check (active_rules_count >= 0),
  profiles_evaluated integer not null default 0 check (profiles_evaluated >= 0),
  name_accuracy_pct numeric(5,2) check (name_accuracy_pct between 0 and 100),
  headline_accuracy_pct numeric(5,2) check (headline_accuracy_pct between 0 and 100),
  dates_accuracy_pct numeric(5,2) check (dates_accuracy_pct between 0 and 100),
  skills_kept_pct numeric(5,2) check (skills_kept_pct between 0 and 100),
  skills_found_pct numeric(5,2) check (skills_found_pct between 0 and 100),
  overall_accuracy_pct numeric(5,2) check (overall_accuracy_pct between 0 and 100),
  by_file_ext jsonb not null default '{}'::jsonb check (jsonb_typeof(by_file_ext) = 'object' and length(by_file_ext::text) <= 1000),
  created_at timestamptz not null default now()
);
create index if not exists cv_replay_runs_recent on public.cv_replay_runs (created_at desc);
alter table public.cv_replay_runs enable row level security;
revoke all on public.cv_replay_runs from public, anon, authenticated;

-- One page of CVs to read again, after p_after (by CV id). Only CVs with text and a profile the
-- candidate approved from them; the first such profile is the one compared, before later edits.
create or replace function public.cv_replay_batch(p_secret text, p_after uuid default null, p_limit integer default 50)
returns table (cv_id uuid, mime_type text, extracted_text text, approved jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.alert_cron_ok(p_secret) then raise exception 'not allowed'; end if;
  return query
    select c.id, c.mime_type, c.extracted_text, first.data
    from public.cv_documents c
    cross join lateral (
      select v.data from public.profile_versions v
      where v.source_cv_id = c.id and v.user_id = c.user_id and v.status = 'approved'
      order by v.version asc limit 1) first
    where c.parse_status = 'parsed' and c.extracted_text is not null
      and (p_after is null or c.id > p_after)
      and not public.deletion_pending(c.user_id)
      and not exists (select 1 from public.admin_bin b where b.user_id = c.user_id)
    order by c.id
    limit least(greatest(coalesce(p_limit, 50), 1), 100);
end $$;
revoke all on function public.cv_replay_batch(text, uuid, integer) from public, anon, authenticated;
grant execute on function public.cv_replay_batch(text, uuid, integer) to anon;

-- Keep one run's totals.
create or replace function public.cv_replay_record(p_secret text, p_run jsonb) returns uuid
language plpgsql volatile security definer set search_path = public as $$
declare id uuid;
  pct_of constant text[] := array['name_accuracy_pct', 'headline_accuracy_pct', 'dates_accuracy_pct', 'skills_kept_pct', 'skills_found_pct', 'overall_accuracy_pct'];
begin
  if not public.alert_cron_ok(p_secret) then raise exception 'not allowed'; end if;
  if jsonb_typeof(p_run) <> 'object' then raise exception 'bad run'; end if;
  insert into public.cv_replay_runs (run_source, parser_version, active_rules_count, profiles_evaluated,
      name_accuracy_pct, headline_accuracy_pct, dates_accuracy_pct, skills_kept_pct, skills_found_pct, overall_accuracy_pct, by_file_ext)
    values (p_run->>'run_source', left(coalesce(p_run->>'parser_version', 'unknown'), 40),
      coalesce((p_run->>'active_rules_count')::integer, 0), coalesce((p_run->>'profiles_evaluated')::integer, 0),
      (p_run->>pct_of[1])::numeric, (p_run->>pct_of[2])::numeric, (p_run->>pct_of[3])::numeric,
      (p_run->>pct_of[4])::numeric, (p_run->>pct_of[5])::numeric, (p_run->>pct_of[6])::numeric,
      coalesce(p_run->'by_file_ext', '{}'::jsonb))
    returning cv_replay_runs.id into id;
  -- A year of nightly runs is plenty.
  delete from public.cv_replay_runs where created_at < now() - interval '400 days';
  return id;
end $$;
revoke all on function public.cv_replay_record(text, jsonb) from public, anon, authenticated;
grant execute on function public.cv_replay_record(text, jsonb) to anon;

-- Admin: the latest runs, newest first.
create or replace function public.admin_cv_replay_runs(p_limit integer default 30) returns setof public.cv_replay_runs
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return query select * from public.cv_replay_runs order by created_at desc limit least(greatest(coalesce(p_limit, 30), 1), 200);
end $$;
revoke all on function public.admin_cv_replay_runs(integer) from public, anon;
grant execute on function public.admin_cv_replay_runs(integer) to authenticated;
