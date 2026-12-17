-- The admin console: /admin as a paged, filtered table for thousands of accounts, a panel per
-- person, and bulk credits and batch labels.
--
-- accounts.admin_batch: a label only admins set (Wave 1, ...). Candidates never see it.
-- Filters read the person's latest approved profile: location, years of experience and the first
-- target role in their preferences, as they typed or approved them. Nothing is guessed.
-- Bulk changes name the people (ids) or the filter, and the number the admin confirmed: if the
-- number no longer matches, nothing changes. Each bulk change logs one summary line, and one line
-- per person tied to it (admin_log.bulk_id), which the main log hides and the person's panel shows.
-- A summary keeps the filter but not search text, which could be someone's email.

alter table public.accounts add column if not exists admin_batch text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'accounts_admin_batch_format') then
    alter table public.accounts add constraint accounts_admin_batch_format
      check (admin_batch ~ '^[[:alnum:]][[:alnum:] ._-]{0,39}$');
  end if;
end $$;
create index if not exists accounts_admin_batch_idx on public.accounts (admin_batch) where admin_batch is not null;
create index if not exists accounts_join_source_idx on public.accounts (join_source) where join_source is not null;
create index if not exists profile_versions_approved_idx on public.profile_versions (user_id, version desc) where status = 'approved';

alter table public.admin_log add column if not exists bulk_id bigint;
create index if not exists admin_log_bulk_idx on public.admin_log (bulk_id) where bulk_id is not null;
create index if not exists admin_log_target_idx on public.admin_log (target_user, at desc);

-- Experience band for a number of years: the filter's values.
create or replace function public.admin_exp_band(p_years numeric) returns text
language sql immutable as $$
  select case when p_years is null then 'none' when p_years < 3 then '0-2' when p_years < 6 then '3-5'
    when p_years <= 10 then '6-10' else '10+' end
$$;

-- Everyone not in the bin, with what the console shows and filters by. Internal: no grants.
create or replace function public.admin_people(p_filter jsonb default '{}'::jsonb)
returns table (
  user_id uuid, email text, name text, provider text, join_source text, batch text,
  created_at timestamptz, last_sign_in_at timestamptz, runs_used numeric, bonus integer,
  cv_used integer, cv_bonus integer, location text, years numeric, role text, approved boolean
)
language plpgsql stable security definer set search_path = public as $$
declare
  f jsonb := coalesce(p_filter, '{}'::jsonb);
  q text := nullif(btrim(coalesce(f->>'q', '')), '');
  like_q text := '%' || replace(replace(replace(coalesce(q, ''), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  fb text := nullif(f->>'batch', ''); fs text := nullif(f->>'source', '');
  fl text := nullif(lower(btrim(coalesce(f->>'loc', ''))), ''); fe text := nullif(f->>'exp', '');
  fr text := nullif(lower(btrim(coalesce(f->>'role', ''))), ''); fa text := nullif(f->>'act', '');
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return query
    with base as (
      select a.user_id, u.email::text as email,
        nullif(btrim(coalesce(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', '')), '') as name,
        u.raw_app_meta_data->>'provider' as provider, a.join_source, a.admin_batch,
        u.created_at, u.last_sign_in_at,
        case when a.hosted_ai_period_start >= date_trunc('month', now()) then a.hosted_ai_used else 0 end as runs_used,
        a.hosted_ai_bonus, a.free_cv_builds_used, a.free_cv_build_bonus,
        nullif(btrim(p.data->>'location'), '') as location,
        case when jsonb_typeof(p.data->'years_experience') = 'number' then (p.data->>'years_experience')::numeric end as years,
        nullif(btrim(split_part(coalesce(p.preferences->>'desired_roles', ''), ',', 1)), '') as role,
        p.user_id is not null as approved
      from public.accounts a
        join auth.users u on u.id = a.user_id
        left join lateral (
          select pv.user_id, pv.data, pv.preferences from public.profile_versions pv
          where pv.user_id = a.user_id and pv.status = 'approved' order by pv.version desc limit 1
        ) p on true
      where not exists (select 1 from public.admin_bin b where b.user_id = a.user_id)
    )
    select b.user_id, b.email, b.name, b.provider, b.join_source, b.admin_batch, b.created_at, b.last_sign_in_at,
      b.runs_used, b.hosted_ai_bonus, b.free_cv_builds_used, b.free_cv_build_bonus, b.location, b.years, b.role, b.approved
    from base b
    where (q is null or b.email ilike like_q or coalesce(b.name, '') ilike like_q)
      and (fb is null or (fb = '-' and b.admin_batch is null) or b.admin_batch = fb)
      and (fs is null or (fs = '-' and b.join_source is null) or b.join_source = fs)
      and (fl is null or (fl = '-' and b.location is null) or lower(b.location) = fl)
      and (fe is null or public.admin_exp_band(b.years) = fe)
      and (fr is null or (fr = '-' and b.role is null) or lower(b.role) = fr)
      and (fa is null
        or (fa = 'recent' and b.last_sign_in_at > now() - interval '7 days')
        or (fa = 'ai' and (b.runs_used > 0 or b.free_cv_builds_used > 0))
        or (fa = 'credits' and (b.hosted_ai_bonus > 0 or b.free_cv_build_bonus > 0)));
end $$;
revoke all on function public.admin_people(jsonb) from public, anon, authenticated;

-- One page of people: {total, rows}. p_per is 25, 50 or 100.
create or replace function public.admin_list_people(p_filter jsonb default '{}'::jsonb, p_sort text default 'joined',
  p_page integer default 1, p_per integer default 50) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  per integer := case when p_per in (25, 50, 100) then p_per else 50 end;
  pg integer := greatest(1, least(10000, coalesce(p_page, 1)));
  total integer; rows jsonb;
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  select count(*) into total from public.admin_people(p_filter);
  select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) into rows from (
    select * from public.admin_people(p_filter) p
    order by
      case when p_sort = 'seen' then p.last_sign_in_at end desc nulls last,
      case when p_sort = 'runs' then p.runs_used end desc,
      case when p_sort = 'oldest' then p.created_at end asc,
      p.created_at desc, p.user_id
    limit per offset (pg - 1) * per
  ) x;
  return jsonb_build_object('total', total, 'page', pg, 'per', per, 'rows', rows);
end $$;
revoke all on function public.admin_list_people(jsonb, text, integer, integer) from public, anon;
grant execute on function public.admin_list_people(jsonb, text, integer, integer) to authenticated;

-- The values each filter offers, with counts. Location and role are grouped case-blind.
create or replace function public.admin_people_facets() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return (
    with p as (select * from public.admin_people('{}'::jsonb))
    select jsonb_build_object(
      'batches', coalesce((select jsonb_agg(jsonb_build_object('value', batch, 'n', n) order by batch)
        from (select batch, count(*) n from p where batch is not null group by 1) s), '[]'),
      'sources', coalesce((select jsonb_agg(jsonb_build_object('value', join_source, 'n', n) order by join_source)
        from (select join_source, count(*) n from p where join_source is not null group by 1) s), '[]'),
      'locations', coalesce((select jsonb_agg(jsonb_build_object('value', k, 'label', l, 'n', n) order by n desc, k)
        from (select lower(location) k, min(location) l, count(*) n from p where location is not null group by 1 order by 3 desc, 1 limit 100) s), '[]'),
      'roles', coalesce((select jsonb_agg(jsonb_build_object('value', k, 'label', l, 'n', n) order by n desc, k)
        from (select lower(role) k, min(role) l, count(*) n from p where role is not null group by 1 order by 3 desc, 1 limit 100) s), '[]')
    )
  );
end $$;
revoke all on function public.admin_people_facets() from public, anon;
grant execute on function public.admin_people_facets() to authenticated;

-- One person for the panel: their row, counts of applications, and their own change history.
create or replace function public.admin_person(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  select to_jsonb(p) into r from public.admin_people('{}'::jsonb) p where p.user_id = p_user;
  if r is null then return null; end if;
  return r || jsonb_build_object(
    'tracked', (select count(*) from public.applications where user_id = p_user),
    'applied', (select count(*) from public.applications where user_id = p_user and stage in ('applied', 'interviewing', 'offer')),
    'prepared', (select count(distinct job_id) from public.document_versions where user_id = p_user),
    'history', coalesce((select jsonb_agg(jsonb_build_object('at', l.at, 'action', l.action, 'amount', l.amount, 'detail', l.detail, 'admin_email', b.email) order by l.at desc)
      from (select * from public.admin_log where target_user = p_user order by at desc, id desc limit 20) l
      left join auth.users b on b.id = l.admin_id), '[]'));
end $$;
revoke all on function public.admin_person(uuid) from public, anon;
grant execute on function public.admin_person(uuid) to authenticated;

-- Who a bulk change reaches: the ids given (not binned), or everyone the filter matches;
-- accounts being deleted are left out. Internal.
create or replace function public.admin_bulk_targets(p_users uuid[], p_filter jsonb) returns setof uuid
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if (p_users is null) = (p_filter is null) then raise exception 'name the people or the filter, not both'; end if;
  return query
    select p.user_id from public.admin_people(coalesce(p_filter, '{}'::jsonb)) p
    where (p_users is null or p.user_id = any(p_users)) and not public.deletion_pending(p.user_id);
end $$;
revoke all on function public.admin_bulk_targets(uuid[], jsonb) from public, anon, authenticated;

-- Give or take back runs and CV builds for many people at once. p_expect is the number the admin
-- confirmed; if it no longer matches, nothing changes. Returns {people, runs, cv, capped}.
create or replace function public.admin_bulk_adjust(p_users uuid[], p_filter jsonb, p_runs integer, p_cv integer,
  p_note text, p_expect integer) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  n text := nullif(left(btrim(coalesce(p_note, '')), 200), '');
  r integer := coalesce(p_runs, 0); c integer := coalesce(p_cv, 0);
  ids uuid[]; total integer; summary_id bigint; out jsonb;
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if r not between -100 and 100 then raise exception 'runs must be between -100 and 100'; end if;
  if c not between -20 and 20 then raise exception 'CV builds must be between -20 and 20'; end if;
  if r = 0 and c = 0 then raise exception 'nothing to change'; end if;
  select array_agg(t) into ids from public.admin_bulk_targets(p_users, p_filter) t;
  total := coalesce(cardinality(ids), 0);
  if total = 0 then raise exception 'no one to change'; end if;
  if total > 10000 then raise exception 'too many people at once'; end if;
  if p_expect is distinct from total then raise exception 'count changed: %', total; end if;

  insert into public.admin_log (admin_id, action, amount, detail)
    values (auth.uid(), 'bulk_credits', total, jsonb_build_object('runs', r, 'cv', c, 'note', n,
      'filter', case when p_filter is not null then (p_filter - 'q') || jsonb_build_object('search', p_filter ? 'q' and btrim(p_filter->>'q') <> '') end)::text)
    returning id into summary_id;

  with old as (
    select user_id, hosted_ai_bonus o_runs, free_cv_build_bonus o_cv from public.accounts where user_id = any(ids) for update
  ), upd as (
    update public.accounts a set hosted_ai_bonus = greatest(0, least(100, old.o_runs + r)),
      free_cv_build_bonus = greatest(0, least(20, old.o_cv + c))
    from old where a.user_id = old.user_id
    returning a.user_id, a.hosted_ai_bonus - old.o_runs d_runs, a.free_cv_build_bonus - old.o_cv d_cv
  ), logs as (
    insert into public.admin_log (admin_id, action, target_user, amount, detail, bulk_id)
      select auth.uid(), 'bonus', user_id, d_runs, n, summary_id from upd where d_runs <> 0
      union all
      select auth.uid(), 'cv_bonus', user_id, d_cv, n, summary_id from upd where d_cv <> 0
  )
  select jsonb_build_object('people', total, 'runs', coalesce(sum(d_runs), 0), 'cv', coalesce(sum(d_cv), 0),
    'capped', count(*) filter (where d_runs <> r or d_cv <> c)) into out from upd;

  update public.admin_log set detail = (detail::jsonb || jsonb_build_object('got', out))::text where id = summary_id;
  return out;
end $$;
revoke all on function public.admin_bulk_adjust(uuid[], jsonb, integer, integer, text, integer) from public, anon;
grant execute on function public.admin_bulk_adjust(uuid[], jsonb, integer, integer, text, integer) to authenticated;

-- Set (or with null, clear) the batch label for many people, or one. One person: a single log line.
create or replace function public.admin_set_batch(p_users uuid[], p_filter jsonb, p_batch text, p_expect integer) returns integer
language plpgsql volatile security definer set search_path = public as $$
declare
  label text := nullif(btrim(coalesce(p_batch, '')), '');
  ids uuid[]; total integer; summary_id bigint;
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if label is not null and label !~ '^[[:alnum:]][[:alnum:] ._-]{0,39}$' then raise exception 'bad batch label'; end if;
  select array_agg(t) into ids from public.admin_bulk_targets(p_users, p_filter) t;
  total := coalesce(cardinality(ids), 0);
  if total = 0 then raise exception 'no one to change'; end if;
  if total > 10000 then raise exception 'too many people at once'; end if;
  if p_expect is distinct from total then raise exception 'count changed: %', total; end if;

  if total > 1 then
    insert into public.admin_log (admin_id, action, amount, detail)
      values (auth.uid(), 'bulk_batch', total, jsonb_build_object('batch', label,
        'filter', case when p_filter is not null then (p_filter - 'q') || jsonb_build_object('search', p_filter ? 'q' and btrim(p_filter->>'q') <> '') end)::text)
      returning id into summary_id;
  end if;
  update public.accounts set admin_batch = label where user_id = any(ids);
  insert into public.admin_log (admin_id, action, target_user, detail, bulk_id)
    select auth.uid(), 'batch', t, label, summary_id from unnest(ids) t;
  return total;
end $$;
revoke all on function public.admin_set_batch(uuid[], jsonb, text, integer) from public, anon;
grant execute on function public.admin_set_batch(uuid[], jsonb, text, integer) to authenticated;

-- The main change log leaves out the per-person lines of a bulk change; its summary line stands for them.
drop function if exists public.admin_list_log(integer);
create function public.admin_list_log(p_limit integer default 50) returns table (
  at timestamptz, action text, amount integer, admin_email text, target_email text, target_name text, detail text
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return query
    select l.at, l.action, l.amount, b.email::text, t.email::text,
      nullif(btrim(coalesce(t.raw_user_meta_data->>'full_name', t.raw_user_meta_data->>'name', '')), ''), l.detail
    from public.admin_log l
      left join auth.users b on b.id = l.admin_id
      left join auth.users t on t.id = l.target_user
    where l.bulk_id is null
    order by l.at desc, l.id desc
    limit greatest(1, least(200, coalesce(p_limit, 50)));
end $$;
revoke all on function public.admin_list_log(integer) from public, anon;
grant execute on function public.admin_list_log(integer) to authenticated;
