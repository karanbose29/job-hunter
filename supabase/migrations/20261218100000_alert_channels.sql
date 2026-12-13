-- Alert channels: a candidate can follow a job feed as well as an employer's board.
--   rss        an RSS 2.0 or Atom feed (We Work Remotely categories, a candidate's Google Alert)
--   himalayas  a Himalayas job search (public JSON API; remote jobs open to India)
-- A feed is a job_sources row with a feed_url, so it is private, exported, frozen, re-checked
-- daily and removed like a board. Its `board` is a short id made from the address.
-- Works with the app version already deployed: nothing it calls changes its inputs.

alter type public.job_board_provider add value if not exists 'rss';
alter type public.job_board_provider add value if not exists 'himalayas';

alter table public.job_sources add column feed_url text
  check (length(feed_url) <= 2000 and feed_url ~ '^https://[^/@[:space:]]+/' and feed_url !~ '[[:space:]]');
-- Compared as text: values added to an enum cannot be used in the transaction that adds them.
alter table public.job_sources add constraint job_sources_feed_has_url
  check ((provider::text in ('rss', 'himalayas')) = (feed_url is not null));
alter table public.job_sources add constraint job_sources_himalayas_url
  check (provider::text <> 'himalayas' or feed_url ~ '^https://himalayas\.app/jobs/api/search\?');

-- When the source says a job closes, so it can be retired on time (Himalayas asks for this).
alter table public.found_jobs add column expires_at timestamptz;

-- Boards keep their own limit of 20; feeds no longer count toward it.
create or replace function public.add_job_source(p_provider public.job_board_provider, p_board text, p_company text)
returns public.job_sources
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
declare s public.job_sources;
begin
  if uid is null then raise exception 'not signed in'; end if;
  perform pg_advisory_xact_lock(hashtext('job_sources:' || uid::text));
  select * into s from public.job_sources
    where user_id = uid and provider = p_provider and lower(board) = lower(p_board);
  if s.id is not null then return s; end if;
  if (select count(*) from public.job_sources where user_id = uid and feed_url is null) >= 20 then
    raise exception 'source limit reached';
  end if;
  insert into public.job_sources (user_id, provider, board, company)
    values (uid, p_provider, p_board, btrim(p_company)) returning * into s;
  return s;
end $$;

-- Follow a feed. At most 20 per candidate; following one twice returns the existing row. The
-- address is checked again, with its DNS answer, each time the server reads it.
create function public.add_feed_source(p_provider text, p_feed_url text, p_name text)
returns public.job_sources
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
declare s public.job_sources;
declare v_board text := 'feed-' || left(encode(sha256(convert_to(p_feed_url, 'UTF8')), 'hex'), 32);
begin
  if uid is null then raise exception 'not signed in'; end if;
  if p_provider not in ('rss', 'himalayas') then raise exception 'not a feed'; end if;
  perform pg_advisory_xact_lock(hashtext('job_sources:' || uid::text));
  select * into s from public.job_sources where user_id = uid and feed_url = p_feed_url;
  if s.id is not null then return s; end if;
  if (select count(*) from public.job_sources where user_id = uid and feed_url is not null) >= 20 then
    raise exception 'feed limit reached';
  end if;
  insert into public.job_sources (user_id, provider, board, company, feed_url)
    values (uid, p_provider::public.job_board_provider, v_board, left(btrim(p_name), 200), p_feed_url) returning * into s;
  return s;
end $$;
revoke all on function public.add_feed_source(text, text, text) from public, anon;
grant execute on function public.add_feed_source(text, text, text) to authenticated;

-- The scheduled check also needs the feed's address.
drop function public.cron_claim_board_checks(text, int);
create function public.cron_claim_board_checks(p_secret text, p_limit int default 20)
returns table (source_id uuid, provider public.job_board_provider, board text, company text, feed_url text)
language plpgsql security definer set search_path = public as $$
begin
  if not public.alert_cron_ok(p_secret) then raise exception 'not allowed'; end if;
  return query
  with due as (
    select s.id from public.job_sources s
    where coalesce(s.last_checked_at, s.created_at) < now() - interval '20 hours'
      and not exists (select 1 from public.account_deletions z where z.user_id = s.user_id)
    order by coalesce(s.last_checked_at, s.created_at), s.id
    limit least(greatest(p_limit, 0), 100)
    for update skip locked
  )
  update public.job_sources s set last_checked_at = now(), check_open = true
    from due where s.id = due.id
    returning s.id, s.provider, s.board, s.company, s.feed_url;
end $$;
revoke all on function public.cron_claim_board_checks(text, int) from public, authenticated;
grant execute on function public.cron_claim_board_checks(text, int) to anon;

-- A board lists every open job, so a posting missing from it has closed. A feed shows only its
-- latest items, so a posting missing from a feed is retired once it is 30 days old, or once the
-- closing date the feed gave has passed.
CREATE OR REPLACE FUNCTION public.record_source_fetch(p_source uuid, p_postings jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
      coalesce(p->>'summary', '') as summary, (p->>'published_at')::timestamptz as published_at,
      (p->>'expires_at')::timestamptz as expires_at
    from jsonb_array_elements(p_postings) p
  ), ins as (
    insert into public.found_jobs as f (user_id, source_id, external_id, title, company, location, workplace,
        employment_type, department, compensation, url, summary, published_at, expires_at)
      select uid, s.id, external_id, title, company, location, workplace, employment_type, department,
        compensation, url, summary, published_at, expires_at from incoming
    on conflict (source_id, external_id) do update set
      title = excluded.title, company = excluded.company, location = excluded.location,
      workplace = excluded.workplace, employment_type = excluded.employment_type,
      department = excluded.department, compensation = excluded.compensation, url = excluded.url,
      summary = excluded.summary, published_at = excluded.published_at, expires_at = excluded.expires_at,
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
    where source_id = s.id and gone_at is null and not (external_id = any (v_ids))
      and (s.feed_url is null or expires_at < now() or coalesce(published_at, first_seen_at) < now() - interval '30 days');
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
end $function$;

-- Scheduled matching now sees the posting's text as well, so the skills check is the same as on
-- Find jobs.
CREATE OR REPLACE FUNCTION public.cron_match_inputs(p_secret text, p_source uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare uid uuid; pv public.profile_versions;
begin
  if not public.alert_cron_ok(p_secret) then raise exception 'not allowed'; end if;
  uid := public.cron_owner_of(p_source);
  if uid is null then raise exception 'source not found'; end if;
  select * into pv from public.profile_versions where user_id = uid and status = 'approved' order by version desc limit 1;
  if pv.id is null then return null; end if;
  return jsonb_build_object(
    'profile_version', pv.id, 'data', pv.data, 'preferences', coalesce(pv.preferences, '{}'::jsonb),
    'postings', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'title', f.title, 'location', f.location, 'workplace', f.workplace, 'compensation', f.compensation,
        'text', concat_ws(E'\n', f.department, f.summary)))
      from (select * from public.found_jobs where source_id = p_source and (match_profile_version is null or match_profile_version <> pv.id) order by id limit 500) f), '[]'::jsonb));
end $function$;
