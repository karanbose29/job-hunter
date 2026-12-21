-- Fit scores from full descriptions (src/lib/fit/score.ts).
-- - SmartRecruiters lists postings without their text, so the daily run now reads each posting's
--   own page through its official Posting API, newest first and a capped number a run.
--   cron_catalog_missing_details hands out the postings still without text and notes when each was
--   tried, so one that cannot be read is tried again only after 7 days.
-- - Storing a posting's text never blanks text read before, and a changed text marks the fit % of
--   every candidate's copy of that posting to be worked out again.
-- - admin_catalog_description_health counts open catalog postings with no or little text, by board.
-- - Every stored fit % is worked out again on each candidate's next visit, under the new rule
--   that a posting with too little text gets no percentage.

alter table public.catalog_jobs add column if not exists details_tried_at timestamptz;

-- As before, but text that arrives empty is skipped, and changed text marks fit % stale.
create or replace function public.cron_record_catalog_details(p_secret text, p_company uuid, p_items jsonb)
returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if not public.alert_cron_ok(p_secret) then raise exception 'not allowed'; end if;
  if jsonb_typeof(p_items) <> 'array' then raise exception 'items must be an array'; end if;
  if jsonb_array_length(p_items) > 200 then raise exception 'too many items'; end if;
  with changed as (
    update public.catalog_jobs j set details = left(i.value->>'details', 6000)
      from jsonb_array_elements(p_items) i
      where j.company_id = p_company and j.external_id = i.value->>'external_id'
        and coalesce(btrim(i.value->>'details'), '') <> ''
        and j.details is distinct from left(i.value->>'details', 6000)
      returning j.id
  ), stale as (
    update public.found_jobs f set fit_profile_version = null
      from changed c where f.catalog_job_id = c.id and f.fit_profile_version is not null
      returning f.id
  )
  select (select count(*) from changed) into n;
  return n;
end $$;

-- Up to p_limit (at most 300) open SmartRecruiters postings with no text, newest first, not tried
-- in the last 7 days; each is marked as tried now.
create or replace function public.cron_catalog_missing_details(p_secret text, p_limit integer)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare out jsonb;
begin
  if not public.alert_cron_ok(p_secret) then raise exception 'not allowed'; end if;
  with picked as (
    select j.id from public.catalog_jobs j
      join public.catalog_companies c on c.id = j.company_id
      where c.active and c.provider = 'smartrecruiters' and j.gone_at is null and j.details = ''
        and (j.details_tried_at is null or j.details_tried_at < now() - interval '7 days')
      order by j.first_seen_at desc, j.id
      limit least(greatest(coalesce(p_limit, 0), 0), 300)
      for update of j skip locked
  ), marked as (
    update public.catalog_jobs j set details_tried_at = now() from picked p where j.id = p.id
      returning j.company_id, j.external_id, j.first_seen_at
  )
  select coalesce(jsonb_agg(jsonb_build_object('company_id', m.company_id, 'provider', c.provider, 'board', c.board,
      'company', c.company, 'external_id', m.external_id) order by m.first_seen_at desc), '[]'::jsonb)
    into out
    from marked m join public.catalog_companies c on c.id = m.company_id;
  return out;
end $$;

-- Open catalog postings by board: how many, how many with no text, and how many with under 200 characters.
create or replace function public.admin_catalog_description_health()
returns table (provider text, jobs bigint, missing bigint, short bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return query
    select c.provider::text, count(*), count(*) filter (where j.details = ''),
      count(*) filter (where j.details <> '' and char_length(j.details) < 200)
    from public.catalog_jobs j join public.catalog_companies c on c.id = j.company_id
    where c.active and j.gone_at is null
    group by c.provider order by 3 desc, 1;
end $$;

-- Every stored fit % is worked out again under the new rule on the candidate's next visit.
update public.found_jobs set fit_profile_version = null where fit_profile_version is not null;

-- Supabase grants new functions to anon and authenticated by default; restate who may call each.
revoke all on function public.cron_record_catalog_details(text, uuid, jsonb) from public, authenticated;
grant execute on function public.cron_record_catalog_details(text, uuid, jsonb) to anon;
revoke all on function public.cron_catalog_missing_details(text, integer) from public, authenticated;
grant execute on function public.cron_catalog_missing_details(text, integer) to anon;
revoke all on function public.admin_catalog_description_health() from public, anon;
grant execute on function public.admin_catalog_description_health() to authenticated;
