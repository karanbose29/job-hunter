-- B2: job discovery from employers' public job boards (Greenhouse, Lever, Ashby).
-- A candidate adds a company's board; the app reads its published postings on demand and keeps
-- a short summary of each. Saving one re-reads the full posting and creates a normal job card.
-- Everything here is private to its owner, exported, frozen during deletion, and removed with
-- the account.

create type public.job_board_provider as enum ('greenhouse', 'lever', 'ashby');

create table public.job_sources (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  provider public.job_board_provider not null,
  board text not null check (board ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$'),
  company text not null check (length(company) between 1 and 200),
  created_at timestamptz not null default now(),
  -- Set when a check starts, so two checks of one board cannot run within 10 minutes.
  last_checked_at timestamptz,
  -- True between a claimed check and its recorded result; results are accepted only then.
  check_open boolean not null default false,
  last_status text check (last_status in ('ok', 'not_found', 'failed')),
  last_error text check (length(last_error) <= 300),
  last_found integer check (last_found >= 0)
);
create unique index job_sources_one_per_board on public.job_sources (user_id, provider, lower(board));

create table public.found_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  source_id uuid not null references public.job_sources (id) on delete cascade,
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
  -- Set when the posting is no longer on the board; cleared if it comes back.
  gone_at timestamptz,
  dismissed_at timestamptz,
  saved_job_id uuid references public.jobs (id) on delete set null,
  unique (source_id, external_id)
);
create index found_jobs_feed on public.found_jobs (user_id, first_seen_at desc, id desc);

alter table public.job_sources enable row level security;
alter table public.found_jobs enable row level security;

-- Candidates read and remove their own rows. Writes other than delete go through the functions
-- below, so counts, caps and the check interval cannot be bypassed.
create policy job_sources_own_read on public.job_sources for select to authenticated using (user_id = auth.uid());
create policy job_sources_own_delete on public.job_sources for delete to authenticated using (user_id = auth.uid());
create policy found_jobs_own_read on public.found_jobs for select to authenticated using (user_id = auth.uid());

revoke all on public.job_sources, public.found_jobs from anon, authenticated;
grant select, delete on public.job_sources to authenticated;
grant select on public.found_jobs to authenticated;

-- Same freeze as every other user table while an account deletion is pending. The final cascade
-- sets found_jobs.saved_job_id to null, which the trigger lets through under app.deleting_account.
create trigger zz_refuse_while_deleting before insert or update on public.job_sources
  for each row execute function public.refuse_while_deleting();
create trigger zz_refuse_while_deleting before insert or update on public.found_jobs
  for each row execute function public.refuse_while_deleting();

-- Add a board. At most 20 per candidate; adding one twice returns the existing row.
create function public.add_job_source(p_provider public.job_board_provider, p_board text, p_company text)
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
  if (select count(*) from public.job_sources where user_id = uid) >= 20 then
    raise exception 'source limit reached';
  end if;
  insert into public.job_sources (user_id, provider, board, company)
    values (uid, p_provider, p_board, btrim(p_company)) returning * into s;
  return s;
end $$;

-- Start a check: succeeds at most once per board every 10 minutes.
create function public.claim_source_check(p_source uuid)
returns public.job_sources
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
declare s public.job_sources;
begin
  if uid is null then raise exception 'not signed in'; end if;
  update public.job_sources set last_checked_at = now(), check_open = true
    where id = p_source and user_id = uid
      and (last_checked_at is null or last_checked_at < now() - interval '10 minutes')
    returning * into s;
  if s.id is null then
    if exists (select 1 from public.job_sources where id = p_source and user_id = uid) then
      raise exception 'checked recently';
    end if;
    raise exception 'source not found';
  end if;
  return s;
end $$;

-- Record a failed check. Only after a claim (the check time is not changed).
create function public.record_source_failure(p_source uuid, p_status text, p_error text)
returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not signed in'; end if;
  if p_status not in ('not_found', 'failed') then raise exception 'bad status'; end if;
  update public.job_sources set last_status = p_status, last_error = left(p_error, 300), check_open = false
    where id = p_source and user_id = uid and check_open;
  if not found then raise exception 'no check in progress'; end if;
end $$;

-- Record a successful check in one transaction: add new postings, refresh ones still listed,
-- mark the rest gone, and forget unsaved gone postings after 30 days (or beyond 500 per board).
-- Accepted only for a claimed check. p_postings is an array of normalised postings, at most 500.
create function public.record_source_fetch(p_source uuid, p_postings jsonb)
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
      last_seen_at = now(), gone_at = null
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

-- Hide a posting from the list (or show it again).
create function public.dismiss_found_job(p_found uuid, p_dismissed boolean)
returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not signed in'; end if;
  update public.found_jobs set dismissed_at = case when p_dismissed then coalesce(dismissed_at, now()) end
    where id = p_found and user_id = uid;
  if not found then raise exception 'found job not found'; end if;
end $$;

-- Save a posting to the tracker: creates the job and its Saved card through add_job (using the
-- posting's id as the request id, so a repeat returns the same job) and links them.
create function public.save_found_job(p_found uuid, p_description text, p_location text, p_compensation text)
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
  return out;
end $$;

-- Internal: link a posting to the job saved from it. Only callable by save_found_job's caller for
-- their own rows (ownership of both rows is checked).
create function public.link_found_job(p_found uuid, p_job uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not signed in'; end if;
  if not exists (select 1 from public.jobs where id = p_job and user_id = uid) then raise exception 'job not found'; end if;
  update public.found_jobs set saved_job_id = p_job where id = p_found and user_id = uid;
  if not found then raise exception 'found job not found'; end if;
end $$;

revoke all on function public.add_job_source(public.job_board_provider, text, text) from public, anon;
revoke all on function public.claim_source_check(uuid) from public, anon;
revoke all on function public.record_source_failure(uuid, text, text) from public, anon;
revoke all on function public.record_source_fetch(uuid, jsonb) from public, anon;
revoke all on function public.dismiss_found_job(uuid, boolean) from public, anon;
revoke all on function public.save_found_job(uuid, text, text, text) from public, anon;
revoke all on function public.link_found_job(uuid, uuid) from public, anon;
grant execute on function public.add_job_source(public.job_board_provider, text, text) to authenticated;
grant execute on function public.claim_source_check(uuid) to authenticated;
grant execute on function public.record_source_failure(uuid, text, text) to authenticated;
grant execute on function public.record_source_fetch(uuid, jsonb) to authenticated;
grant execute on function public.dismiss_found_job(uuid, boolean) to authenticated;
grant execute on function public.save_found_job(uuid, text, text, text) to authenticated;
grant execute on function public.link_found_job(uuid, uuid) to authenticated;
