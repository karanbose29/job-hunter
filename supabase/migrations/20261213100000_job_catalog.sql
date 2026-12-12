-- Jobs for you: a shared list of hiring companies whose public job boards Job Hunter reads every
-- day, so candidates get jobs matched to their approved profile without following any board.
--
-- The catalog (companies and their open postings) is public job-ad data, the same for everyone,
-- read once a day by the scheduled run (cron secret, as for board re-checks). Postings that match
-- a candidate's profile are copied into their own found_jobs, where the existing list, saving,
-- hiding, matching and alerts already work. Only the employers' public posting APIs are used.

create table public.catalog_companies (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('greenhouse', 'lever', 'ashby', 'smartrecruiters')),
  board text not null check (board ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$'),
  company text not null check (length(company) between 1 and 200),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  last_checked_at timestamptz,
  check_open boolean not null default false,
  last_status text check (last_status in ('ok', 'not_found', 'failed')),
  last_error text check (length(last_error) <= 300),
  last_found integer check (last_found >= 0)
);
create unique index catalog_companies_one_per_board on public.catalog_companies (provider, lower(board));

create table public.catalog_jobs (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.catalog_companies (id) on delete cascade,
  external_id text not null check (length(external_id) between 1 and 200),
  title text not null check (length(title) between 1 and 300),
  company text not null check (length(company) between 1 and 300),
  location text check (length(location) <= 300),
  workplace text check (workplace in ('remote', 'hybrid', 'onsite')),
  employment_type text check (length(employment_type) <= 60),
  department text check (length(department) <= 200),
  compensation text check (length(compensation) <= 200),
  url text not null check (length(url) <= 2000 and url ~ '^https://'),
  summary text not null default '' check (length(summary) <= 600),
  published_at timestamptz,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  gone_at timestamptz,
  unique (company_id, external_id)
);
create index catalog_jobs_open on public.catalog_jobs (first_seen_at desc) where gone_at is null;

-- Public job ads: any signed-in candidate may read them (saving re-reads the full posting from
-- the company's board). Nobody writes them except the functions below.
alter table public.catalog_companies enable row level security;
alter table public.catalog_jobs enable row level security;
create policy catalog_companies_read on public.catalog_companies for select to authenticated using (true);
create policy catalog_jobs_read on public.catalog_jobs for select to authenticated using (true);
revoke all on public.catalog_companies, public.catalog_jobs from anon, authenticated;
grant select on public.catalog_companies, public.catalog_jobs to authenticated;

-- A candidate's found_jobs row comes either from a board they follow or from the catalog.
alter table public.found_jobs
  alter column source_id drop not null,
  add column from_catalog boolean not null default false,
  add column catalog_job_id uuid references public.catalog_jobs (id) on delete set null,
  add constraint found_jobs_one_origin check ((source_id is not null) <> from_catalog);
create unique index found_jobs_one_per_catalog_job on public.found_jobs (user_id, catalog_job_id) where catalog_job_id is not null;

-- When each candidate last had catalog jobs delivered, and against which profile, so viewing the
-- list does not redo the work every time. Private, exported, frozen and deleted like other rows.
create table public.catalog_deliveries (
  user_id uuid primary key references auth.users (id) on delete cascade,
  profile_version uuid references public.profile_versions (id) on delete set null,
  delivered_at timestamptz not null default now()
);
alter table public.catalog_deliveries enable row level security;
create policy catalog_deliveries_own_read on public.catalog_deliveries for select to authenticated using (user_id = auth.uid());
revoke all on public.catalog_deliveries from anon, authenticated;
grant select on public.catalog_deliveries to authenticated;
create trigger zz_refuse_while_deleting before insert or update on public.catalog_deliveries
  for each row execute function public.refuse_while_deleting();

-- ---------- reading the catalog (scheduled run only) ----------

-- Claim up to p_limit active companies not checked in the last 20 hours, least recently first.
create function public.cron_claim_catalog(p_secret text, p_limit int default 8)
returns table (company_id uuid, provider text, board text, company text)
language plpgsql security definer set search_path = public as $$
begin
  if not public.alert_cron_ok(p_secret) then raise exception 'not allowed'; end if;
  return query
  with due as (
    select c.id from public.catalog_companies c
    where c.active and coalesce(c.last_checked_at, '-infinity'::timestamptz) < now() - interval '20 hours'
    order by c.last_checked_at nulls first, c.id
    limit least(greatest(p_limit, 0), 50)
    for update skip locked
  )
  update public.catalog_companies c set last_checked_at = now(), check_open = true
    from due where c.id = due.id
    returning c.id, c.provider, c.board, c.company;
end $$;

create function public.cron_record_catalog_failure(p_secret text, p_company uuid, p_status text, p_error text)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.alert_cron_ok(p_secret) then raise exception 'not allowed'; end if;
  if p_status not in ('not_found', 'failed') then raise exception 'bad status'; end if;
  update public.catalog_companies set last_status = p_status, last_error = left(p_error, 300), check_open = false
    where id = p_company and check_open;
  if not found then raise exception 'no check in progress'; end if;
end $$;

-- Record a company's open postings: add new ones, refresh listed ones, mark the rest gone (and
-- the candidates' copies with them), and forget postings gone for 30 days.
create function public.cron_record_catalog_fetch(p_secret text, p_company uuid, p_postings jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare c public.catalog_companies;
declare v_ids text[];
declare v_added integer;
declare v_gone integer;
begin
  if not public.alert_cron_ok(p_secret) then raise exception 'not allowed'; end if;
  select * into c from public.catalog_companies where id = p_company for update;
  if c.id is null then raise exception 'company not found'; end if;
  if not c.check_open then raise exception 'no check in progress'; end if;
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
    insert into public.catalog_jobs as j (company_id, external_id, title, company, location, workplace,
        employment_type, department, compensation, url, summary, published_at)
      select c.id, external_id, title, company, location, workplace, employment_type, department,
        compensation, url, summary, published_at from incoming
    on conflict (company_id, external_id) do update set
      title = excluded.title, company = excluded.company, location = excluded.location,
      workplace = excluded.workplace, employment_type = excluded.employment_type,
      department = excluded.department, compensation = excluded.compensation, url = excluded.url,
      summary = excluded.summary, published_at = excluded.published_at,
      last_seen_at = now(), gone_at = null
    returning (xmax = 0) as inserted
  )
  select count(*) filter (where inserted) into v_added from ins;

  update public.catalog_jobs set gone_at = now()
    where company_id = c.id and gone_at is null and not (external_id = any (v_ids));
  get diagnostics v_gone = row_count;

  -- Candidates' copies follow the posting: gone when it goes, back when it returns. The deletion
  -- freeze applies, so copies of candidates whose account is being deleted are left alone.
  update public.found_jobs f set gone_at = case when j.gone_at is null then null else coalesce(f.gone_at, now()) end
    from public.catalog_jobs j
    where f.catalog_job_id = j.id and j.company_id = c.id
      and (f.gone_at is null) <> (j.gone_at is null)
      and not exists (select 1 from public.account_deletions z where z.user_id = f.user_id);
  -- Unsaved copies gone for 30 days are removed, as for followed boards.
  delete from public.found_jobs f using public.catalog_jobs j
    where f.catalog_job_id = j.id and j.company_id = c.id and f.saved_job_id is null
      and f.gone_at < now() - interval '30 days'
      and not exists (select 1 from public.account_deletions z where z.user_id = f.user_id);
  delete from public.catalog_jobs where company_id = c.id and gone_at < now() - interval '30 days';

  update public.catalog_companies set last_status = 'ok', last_error = null, check_open = false,
    last_found = cardinality(v_ids) where id = c.id;

  return jsonb_build_object('added', v_added, 'gone', v_gone, 'listed', cardinality(v_ids));
end $$;

-- ---------- delivering matched jobs to a candidate ----------

-- What matching needs for the signed-in candidate: their latest approved profile and the open
-- catalog postings first seen in the last 30 days that they do not have yet (at most 5,000).
-- Null when there is no approved profile.
create function public.catalog_inputs()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid();
declare pv public.profile_versions;
begin
  if uid is null then raise exception 'not signed in'; end if;
  select * into pv from public.profile_versions where user_id = uid and status = 'approved' order by version desc limit 1;
  if pv.id is null then return null; end if;
  return jsonb_build_object(
    'profile_version', pv.id, 'data', pv.data, 'preferences', coalesce(pv.preferences, '{}'::jsonb),
    'postings', coalesce((select jsonb_agg(jsonb_build_object('id', j.id, 'title', j.title, 'location', j.location, 'workplace', j.workplace, 'compensation', j.compensation))
      from (select * from public.catalog_jobs j
            where j.gone_at is null and j.first_seen_at > now() - interval '30 days'
              and not exists (select 1 from public.found_jobs f where f.user_id = uid and f.catalog_job_id = j.id)
            order by j.first_seen_at desc, j.id limit 5000) j), '[]'::jsonb));
end $$;

-- Copy the chosen catalog postings, with the matches the app computed against p_profile_version,
-- into the signed-in candidate's found_jobs (at most 200 a call, and at most 500 unsaved open
-- catalog jobs in all), and note the delivery. Postings they already have are skipped.
create function public.deliver_catalog_jobs(p_profile_version uuid, p_items jsonb)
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
      match, match_level, match_profile_version)
    select uid, null, true, j.id, j.external_id, j.title, j.company, j.location, j.workplace, j.employment_type,
      j.department, j.compensation, j.url, j.summary, j.published_at,
      i.value->'match', i.value->>'level', p_profile_version
    from jsonb_array_elements(p_items) i
    join public.catalog_jobs j on j.id = (i.value->>'id')::uuid and j.gone_at is null
    where not exists (select 1 from public.found_jobs f where f.user_id = uid and f.catalog_job_id = j.id)
    limit greatest(room, 0)
    on conflict do nothing;
  get diagnostics n = row_count;
  insert into public.catalog_deliveries (user_id, profile_version, delivered_at) values (uid, p_profile_version, now())
    on conflict (user_id) do update set profile_version = excluded.profile_version, delivered_at = now();
  return n;
end $$;

-- The scheduled run: candidates with an approved profile whose last delivery is over 20 hours
-- old (or who never had one), oldest first, skipping accounts being deleted.
create function public.cron_catalog_due(p_secret text, p_limit int default 50)
returns table (user_id uuid)
language plpgsql security definer set search_path = public as $$
begin
  if not public.alert_cron_ok(p_secret) then raise exception 'not allowed'; end if;
  return query
  select u.user_id from (select distinct pv.user_id from public.profile_versions pv where pv.status = 'approved') u
    left join public.catalog_deliveries d on d.user_id = u.user_id
    where coalesce(d.delivered_at, '-infinity'::timestamptz) < now() - interval '20 hours'
      and not exists (select 1 from public.account_deletions z where z.user_id = u.user_id)
    order by d.delivered_at nulls first, u.user_id
    limit least(greatest(p_limit, 0), 200);
end $$;

create function public.cron_catalog_inputs(p_secret text, p_user uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.alert_cron_ok(p_secret) then raise exception 'not allowed'; end if;
  perform public.cron_act_as(p_user);
  return public.catalog_inputs();
end $$;

create function public.cron_deliver_catalog_jobs(p_secret text, p_user uuid, p_profile_version uuid, p_items jsonb)
returns integer
language plpgsql security definer set search_path = public as $$
begin
  if not public.alert_cron_ok(p_secret) then raise exception 'not allowed'; end if;
  perform public.cron_act_as(p_user);
  return public.deliver_catalog_jobs(p_profile_version, p_items);
end $$;

-- Supabase grants new functions to anon and authenticated by default; restate who may call each.
revoke all on function public.cron_claim_catalog(text, int) from public, authenticated;
revoke all on function public.cron_record_catalog_failure(text, uuid, text, text) from public, authenticated;
revoke all on function public.cron_record_catalog_fetch(text, uuid, jsonb) from public, authenticated;
revoke all on function public.cron_catalog_due(text, int) from public, authenticated;
revoke all on function public.cron_catalog_inputs(text, uuid) from public, authenticated;
revoke all on function public.cron_deliver_catalog_jobs(text, uuid, uuid, jsonb) from public, authenticated;
grant execute on function public.cron_claim_catalog(text, int) to anon;
grant execute on function public.cron_record_catalog_failure(text, uuid, text, text) to anon;
grant execute on function public.cron_record_catalog_fetch(text, uuid, jsonb) to anon;
grant execute on function public.cron_catalog_due(text, int) to anon;
grant execute on function public.cron_catalog_inputs(text, uuid) to anon;
grant execute on function public.cron_deliver_catalog_jobs(text, uuid, uuid, jsonb) to anon;
revoke all on function public.catalog_inputs() from public, anon;
revoke all on function public.deliver_catalog_jobs(uuid, jsonb) from public, anon;
grant execute on function public.catalog_inputs() to authenticated;
grant execute on function public.deliver_catalog_jobs(uuid, jsonb) to authenticated;

-- ---------- the starting list ----------
-- Companies checked on 12 Dec 2026 to have open roles in India on a public board.
insert into public.catalog_companies (provider, board, company) values
  ('greenhouse', 'okta', 'Okta'), ('greenhouse', 'mongodb', 'MongoDB'), ('greenhouse', 'zscaler', 'Zscaler'),
  ('greenhouse', 'stripe', 'Stripe'), ('greenhouse', 'databricks', 'Databricks'), ('greenhouse', 'sigmoid', 'Sigmoid'),
  ('greenhouse', 'inmobi', 'InMobi'), ('greenhouse', 'stage', 'STAGE'), ('greenhouse', 'roblox', 'Roblox'),
  ('greenhouse', 'gitlab', 'GitLab'), ('greenhouse', 'toast', 'Toast'), ('greenhouse', 'glance', 'Glance'),
  ('greenhouse', 'groww', 'Groww'), ('greenhouse', 'elastic', 'Elastic'), ('greenhouse', 'twilio', 'Twilio'),
  ('greenhouse', 'airbnb', 'Airbnb'), ('greenhouse', 'coinbase', 'Coinbase'), ('greenhouse', 'datadog', 'Datadog'),
  ('greenhouse', 'druva', 'Druva'), ('greenhouse', 'samsara', 'Samsara'), ('greenhouse', 'observeai', 'Observe.AI'),
  ('greenhouse', 'figma', 'Figma'), ('greenhouse', 'rubrik', 'Rubrik'), ('greenhouse', 'fivetran', 'Fivetran'),
  ('greenhouse', 'celonis', 'Celonis'), ('greenhouse', 'netskope', 'Netskope'), ('greenhouse', 'yugabyte', 'Yugabyte'),
  ('greenhouse', 'neo4j', 'Neo4j'), ('greenhouse', 'mixpanel', 'Mixpanel'),
  ('lever', 'paytm', 'Paytm'), ('lever', 'meesho', 'Meesho'), ('lever', 'hevodata', 'Hevo Data'),
  ('lever', 'zeta', 'Zeta'), ('lever', 'mindtickle', 'Mindtickle'), ('lever', 'fampay', 'FamPay'),
  ('lever', 'cred', 'CRED'), ('lever', 'pocketfm', 'Pocket FM'), ('lever', 'nium', 'Nium'),
  ('ashby', 'tekion', 'Tekion'), ('ashby', 'sarvam', 'Sarvam AI'), ('ashby', 'atlan', 'Atlan'),
  ('ashby', 'notion', 'Notion'), ('ashby', 'snowflake', 'Snowflake'), ('ashby', 'uipath', 'UiPath'),
  ('ashby', 'spotdraft', 'SpotDraft'), ('ashby', 'aspora', 'Aspora'), ('ashby', 'clickhouse', 'ClickHouse'),
  ('ashby', 'redis', 'Redis'),
  ('smartrecruiters', 'swiggy', 'Swiggy'), ('smartrecruiters', 'Freshworks', 'Freshworks'),
  ('smartrecruiters', 'Wise', 'Wise'), ('smartrecruiters', 'ixigo', 'ixigo');
