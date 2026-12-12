-- The text of each catalog posting (up to 6,000 characters), so jobs can be matched on the
-- candidate's skills, not only on the title. Public job ads, readable by any signed-in candidate
-- like the rest of catalog_jobs; written only by the scheduled read below.
alter table public.catalog_jobs add column details text not null default '' check (length(details) <= 6000);

-- Store the text of postings just read for a company (at most 200 a call), only where it changed.
create function public.cron_record_catalog_details(p_secret text, p_company uuid, p_items jsonb)
returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if not public.alert_cron_ok(p_secret) then raise exception 'not allowed'; end if;
  if jsonb_typeof(p_items) <> 'array' then raise exception 'items must be an array'; end if;
  if jsonb_array_length(p_items) > 200 then raise exception 'too many items'; end if;
  update public.catalog_jobs j set details = left(coalesce(i.value->>'details', ''), 6000)
    from jsonb_array_elements(p_items) i
    where j.company_id = p_company and j.external_id = i.value->>'external_id'
      and j.details is distinct from left(coalesce(i.value->>'details', ''), 6000);
  get diagnostics n = row_count;
  return n;
end $$;

-- The text of up to 200 catalog postings, for the scheduled delivery's skills check.
create function public.cron_catalog_details(p_secret text, p_ids uuid[])
returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.alert_cron_ok(p_secret) then raise exception 'not allowed'; end if;
  if cardinality(p_ids) > 200 then raise exception 'too many ids'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', j.id, 'details', j.details))
    from public.catalog_jobs j where j.id = any (p_ids)), '[]'::jsonb);
end $$;

-- Delivering keeps the app's order (replaces the version in 20261213100000_job_catalog).
-- Copy the chosen catalog postings, with the matches the app computed against p_profile_version,
-- into the signed-in candidate's found_jobs (at most 200 a call, and at most 500 unsaved open
-- catalog jobs in all), and note the delivery. Postings they already have are skipped. The list
-- shows newest first, so each item is stamped a millisecond after the next: the app's order
-- (own place first, most skills) is the order the candidate sees.
create or replace function public.deliver_catalog_jobs(p_profile_version uuid, p_items jsonb)
returns integer
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
declare room integer;
declare n integer;
begin
  if uid is null then raise exception 'not signed in'; end if;
  if not exists (select 1 from public.profile_versions where id = p_profile_version and user_id = uid and status = 'approved') then
    raise exception 'profile not found';
  end if;
  if jsonb_typeof(p_items) <> 'array' then raise exception 'items must be an array'; end if;
  if jsonb_array_length(p_items) > 200 then raise exception 'too many items'; end if;
  perform pg_advisory_xact_lock(hashtext('catalog_deliveries:' || uid::text));
  room := 500 - (select count(*) from public.found_jobs
    where user_id = uid and from_catalog and saved_job_id is null and gone_at is null and dismissed_at is null);
  insert into public.found_jobs (user_id, source_id, from_catalog, catalog_job_id, external_id, title, company,
      location, workplace, employment_type, department, compensation, url, summary, published_at,
      match, match_level, match_profile_version, first_seen_at)
    select uid, null, true, j.id, j.external_id, j.title, j.company, j.location, j.workplace, j.employment_type,
      j.department, j.compensation, j.url, j.summary, j.published_at,
      i.value->'match', i.value->>'level', p_profile_version, now() - (i.n - 1) * interval '1 millisecond'
    from jsonb_array_elements(p_items) with ordinality as i(value, n)
    join public.catalog_jobs j on j.id = (i.value->>'id')::uuid and j.gone_at is null
    where not exists (select 1 from public.found_jobs f where f.user_id = uid and f.catalog_job_id = j.id)
    order by i.n
    limit greatest(room, 0)
    on conflict do nothing;
  get diagnostics n = row_count;
  insert into public.catalog_deliveries (user_id, profile_version, delivered_at) values (uid, p_profile_version, now())
    on conflict (user_id) do update set profile_version = excluded.profile_version, delivered_at = now();
  return n;
end $$;

-- Supabase grants new functions to anon and authenticated by default; restate who may call each.
revoke all on function public.cron_record_catalog_details(text, uuid, jsonb) from public, authenticated;
revoke all on function public.cron_catalog_details(text, uuid[]) from public, authenticated;
grant execute on function public.cron_record_catalog_details(text, uuid, jsonb) to anon;
grant execute on function public.cron_catalog_details(text, uuid[]) to anon;
