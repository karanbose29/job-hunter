-- /admin → Sources: Job Hunter's company list (the catalog) with health and controls, the public
-- boards and suggested feeds candidates follow (by company or feed, with follower counts), and
-- candidates' own feeds as totals only (a Google Alert feed is personal, so no addresses).
-- Also counts each catalog company's failures in a row. Safe to run twice.

alter table public.catalog_companies add column if not exists fail_streak integer not null default 0 check (fail_streak >= 0);

-- Every check ends by closing check_open (cron_record_catalog_fetch or _failure): count it then.
create or replace function public.catalog_companies_fail_streak() returns trigger
language plpgsql set search_path = public as $$
begin
  if old.check_open and not new.check_open then
    new.fail_streak := case when new.last_status = 'ok' then 0 else old.fail_streak + 1 end;
  end if;
  return new;
end $$;
revoke all on function public.catalog_companies_fail_streak() from public, anon, authenticated;
drop trigger if exists catalog_companies_fail_streak on public.catalog_companies;
create trigger catalog_companies_fail_streak before update on public.catalog_companies
  for each row execute function public.catalog_companies_fail_streak();

-- Everything the Sources tab shows. p_channels: the addresses of Job Hunter's suggested feeds
-- (they live in the app's code), counted by name; every other feed only as totals.
create or replace function public.admin_sources(p_channels text[] default '{}') returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return jsonb_build_object(
    'catalog', coalesce((select jsonb_agg(jsonb_build_object(
        'id', c.id, 'provider', c.provider, 'board', c.board, 'company', c.company, 'active', c.active,
        'created_at', c.created_at, 'last_checked_at', c.last_checked_at, 'last_status', c.last_status,
        'last_error', c.last_error, 'last_found', c.last_found, 'fail_streak', c.fail_streak, 'checking', c.check_open,
        'open_jobs', (select count(*) from public.catalog_jobs j where j.company_id = c.id and j.gone_at is null)
      ) order by lower(c.company)) from public.catalog_companies c), '[]'::jsonb),
    'open_jobs', (select count(*) from public.catalog_jobs where gone_at is null),
    'followed', coalesce((select jsonb_agg(jsonb_build_object(
        'provider', g.provider, 'board', g.board, 'company', g.company, 'followers', g.followers, 'failing', g.failing,
        'last_checked_at', g.last_checked_at,
        'in_catalog', exists (select 1 from public.catalog_companies c where c.provider = g.provider and lower(c.board) = g.board)
      ) order by g.followers desc, g.company)
      from (
        select s.provider::text as provider, lower(s.board) as board, min(s.company) as company,
          count(distinct s.user_id) as followers,
          count(*) filter (where s.last_status in ('not_found', 'failed')) as failing,
          max(s.last_checked_at) as last_checked_at
        from public.job_sources s
        where s.feed_url is null
        group by s.provider, lower(s.board)
      ) g), '[]'::jsonb),
    'channels', coalesce((select jsonb_agg(jsonb_build_object(
        'url', u, 'followers', (select count(distinct s.user_id) from public.job_sources s where s.feed_url = u),
        'failing', (select count(*) from public.job_sources s where s.feed_url = u and s.last_status in ('not_found', 'failed')),
        'last_checked_at', (select max(s.last_checked_at) from public.job_sources s where s.feed_url = u)))
      from unnest(coalesce(p_channels, '{}')) u), '[]'::jsonb),
    'own_feeds', (select jsonb_build_object('feeds', count(*), 'people', count(distinct s.user_id),
        'failing', count(*) filter (where s.last_status in ('not_found', 'failed')))
      from public.job_sources s where s.feed_url is not null and not (s.feed_url = any (coalesce(p_channels, '{}'))))
  );
end $$;
revoke all on function public.admin_sources(text[]) from public, anon;
grant execute on function public.admin_sources(text[]) to authenticated;

create or replace function public.admin_add_catalog_company(p_provider text, p_board text, p_company text) returns uuid
language plpgsql volatile security definer set search_path = public as $$
declare id uuid;
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if p_provider not in ('greenhouse', 'lever', 'ashby', 'smartrecruiters') then raise exception 'unknown provider'; end if;
  if p_board is null or p_board !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$' then raise exception 'bad board'; end if;
  if p_company is null or length(btrim(p_company)) not between 1 and 200 then raise exception 'name the company'; end if;
  if exists (select 1 from public.catalog_companies c where c.provider = p_provider and lower(c.board) = lower(p_board)) then
    raise exception 'already listed';
  end if;
  insert into public.catalog_companies (provider, board, company) values (p_provider, p_board, btrim(p_company)) returning catalog_companies.id into id;
  insert into public.admin_log (admin_id, action, detail) values (auth.uid(), 'catalog_add', left(btrim(p_company) || ' (' || p_provider || ')', 200));
  return id;
end $$;
revoke all on function public.admin_add_catalog_company(text, text, text) from public, anon;
grant execute on function public.admin_add_catalog_company(text, text, text) to authenticated;

-- Pause or resume one company: a paused company is not read, and its jobs stay as they were.
create or replace function public.admin_set_catalog_active(p_id uuid, p_active boolean) returns void
language plpgsql volatile security definer set search_path = public as $$
declare name text;
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  update public.catalog_companies set active = p_active where id = p_id returning company into name;
  if name is null then raise exception 'company not found'; end if;
  insert into public.admin_log (admin_id, action, detail) values (auth.uid(), case when p_active then 'catalog_resume' else 'catalog_pause' end, left(name, 200));
end $$;
revoke all on function public.admin_set_catalog_active(uuid, boolean) from public, anon;
grant execute on function public.admin_set_catalog_active(uuid, boolean) to authenticated;

-- Start a check of one company now (Sync now). The app reads the board and records the result
-- with the scheduled run's own functions. Refused while one is already running, unless it was
-- started over 5 minutes ago (it stopped part way).
create or replace function public.admin_start_catalog_check(p_id uuid)
returns table (company_id uuid, provider text, board text, company text)
language plpgsql volatile security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return query
    update public.catalog_companies c set last_checked_at = now(), check_open = true
      where c.id = p_id and (not c.check_open or c.last_checked_at < now() - interval '5 minutes')
      returning c.id, c.provider, c.board, c.company;
  if not found then
    if exists (select 1 from public.catalog_companies where id = p_id) then raise exception 'check running'; end if;
    raise exception 'company not found';
  end if;
  insert into public.admin_log (admin_id, action, detail)
    values (auth.uid(), 'catalog_sync', (select left(c.company, 200) from public.catalog_companies c where c.id = p_id));
end $$;
revoke all on function public.admin_start_catalog_check(uuid) from public, anon;
grant execute on function public.admin_start_catalog_check(uuid) to authenticated;
