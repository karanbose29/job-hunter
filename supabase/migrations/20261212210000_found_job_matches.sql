-- B3 (first slice): explained matching of found postings against the candidate's approved
-- preferences. The app computes each match (src/lib/fit/match.ts) and stores it with the profile
-- version it used; a newer approved profile, or a change to the posting's title, location,
-- workplace or pay, makes it stale and the app recomputes it on the next view.

alter table public.found_jobs
  add column match jsonb,
  add column match_level text check (match_level in ('meets', 'partly', 'misses')),
  add column match_profile_version uuid references public.profile_versions (id) on delete set null;
create index found_jobs_match on public.found_jobs (user_id, match_level, first_seen_at desc, id desc);

create or replace function public.record_source_fetch(p_source uuid, p_postings jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
declare s public.job_sources;
declare v_ids text[];
declare v_added integer;
declare v_gone integer;
begin
  if uid is null then raise exception 'not signed in'; end if;
  select * into s from public.job_sources where id = p_source and user_id = uid for update;
  if s.id is null then raise exception 'source not found'; end if;
  if not s.check_open then raise exception 'no check in progress'; end if;
  if jsonb_typeof(p_postings) <> 'array' then raise exception 'postings must be an array'; end if;
  if jsonb_array_length(p_postings) > 500 then raise exception 'too many postings'; end if;

  v_ids := array(select distinct p->>'external_id' from jsonb_array_elements(p_postings) p);

  with incoming as (
    select distinct on (p->>'external_id')
      p->>'external_id' as external_id, p->>'title' as title, p->>'company' as company,
      nullif(p->>'location', '') as location, nullif(p->>'workplace', '') as workplace,
      nullif(p->>'employment_type', '') as employment_type, nullif(p->>'department', '') as department,
      nullif(p->>'compensation', '') as compensation, p->>'url' as url,
      coalesce(p->>'summary', '') as summary, (p->>'published_at')::timestamptz as published_at
    from jsonb_array_elements(p_postings) p
  ), ins as (
    insert into public.found_jobs as f (user_id, source_id, external_id, title, company, location, workplace,
        employment_type, department, compensation, url, summary, published_at)
      select uid, s.id, external_id, title, company, location, workplace, employment_type, department,
        compensation, url, summary, published_at from incoming
    on conflict (source_id, external_id) do update set
      title = excluded.title, company = excluded.company, location = excluded.location,
      workplace = excluded.workplace, employment_type = excluded.employment_type,
      department = excluded.department, compensation = excluded.compensation, url = excluded.url,
      summary = excluded.summary, published_at = excluded.published_at,
      last_seen_at = now(), gone_at = null,
      -- A change to anything matching reads makes the stored match stale.
      match_profile_version = case
        when (f.title, f.location, f.workplace, f.compensation)
          is not distinct from (excluded.title, excluded.location, excluded.workplace, excluded.compensation)
        then f.match_profile_version end
    returning (xmax = 0) as inserted
  )
  select count(*) filter (where inserted) into v_added from ins;

  update public.found_jobs set gone_at = now()
    where source_id = s.id and gone_at is null and not (external_id = any (v_ids));
  get diagnostics v_gone = row_count;

  delete from public.found_jobs where id in (
    select id from (
      select id, gone_at, row_number() over (order by gone_at desc, id) as n
      from public.found_jobs where source_id = s.id and saved_job_id is null and gone_at is not null
    ) g where g.gone_at < now() - interval '30 days' or g.n > 500
  );

  update public.job_sources set last_status = 'ok', last_error = null, check_open = false,
    last_found = cardinality(v_ids) where id = s.id;

  return jsonb_build_object('added', v_added, 'gone', v_gone, 'listed', cardinality(v_ids));
end $$;

-- Store matches computed by the app, for the caller's own postings, against the caller's own
-- approved profile version. At most 500 per call.
create function public.record_matches(p_profile_version uuid, p_items jsonb)
returns integer
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
declare n integer;
begin
  if uid is null then raise exception 'not signed in'; end if;
  if not exists (select 1 from public.profile_versions where id = p_profile_version and user_id = uid and status = 'approved') then
    raise exception 'profile not found';
  end if;
  if jsonb_typeof(p_items) <> 'array' then raise exception 'items must be an array'; end if;
  if jsonb_array_length(p_items) > 500 then raise exception 'too many items'; end if;
  update public.found_jobs f set match = i.value->'match', match_level = i.value->>'level', match_profile_version = p_profile_version
    from jsonb_array_elements(p_items) i
    where f.id = (i.value->>'id')::uuid and f.user_id = uid;
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.record_matches(uuid, jsonb) from public, anon;
grant execute on function public.record_matches(uuid, jsonb) to authenticated;
