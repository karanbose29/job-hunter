-- Test accounts: an admin marks an account as a test account in its /admin panel. The Funnel tab
-- leaves test accounts out unless asked, the Users tab can show only real or only test accounts,
-- and the app tags a test account's visits in PostHog (test_account) so PostHog can filter them out.
-- Candidates cannot change the flag: they can read their own accounts row but never write it.
-- Safe to run twice.

alter table public.accounts add column if not exists is_test boolean not null default false;

-- ---------- admin_people: one more column (is_test) and one more filter ('kind': real or test) ----------
-- Same as in 20261231130000_beta_invites.sql otherwise. Its columns change, so it is made again.
drop function if exists public.admin_people(jsonb);
create function public.admin_people(p_filter jsonb default '{}'::jsonb)
returns table (
  user_id uuid, email text, name text, provider text, join_source text, batch text,
  created_at timestamptz, last_sign_in_at timestamptz, runs_used numeric, bonus integer,
  cv_used integer, cv_bonus integer, location text, years numeric, role text, approved boolean, is_test boolean
)
language plpgsql stable security definer set search_path = public as $$
declare
  f jsonb := coalesce(p_filter, '{}'::jsonb);
  q text := nullif(btrim(coalesce(f->>'q', '')), '');
  like_q text := '%' || replace(replace(replace(coalesce(q, ''), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  fb text := nullif(f->>'batch', ''); fs text := nullif(f->>'source', '');
  fl text := nullif(lower(btrim(coalesce(f->>'loc', ''))), ''); fe text := nullif(f->>'exp', '');
  fr text := nullif(lower(btrim(coalesce(f->>'role', ''))), ''); fa text := nullif(f->>'act', '');
  ft text := nullif(f->>'kind', '');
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
        p.user_id is not null as approved, a.is_test
      from public.accounts a
        join auth.users u on u.id = a.user_id
        left join lateral (
          select pv.user_id, pv.data, pv.preferences from public.profile_versions pv
          where pv.user_id = a.user_id and pv.status = 'approved' order by pv.version desc limit 1
        ) p on true
      where not exists (select 1 from public.admin_bin b where b.user_id = a.user_id)
    )
    select b.user_id, b.email, b.name, b.provider, b.join_source, b.admin_batch, b.created_at, b.last_sign_in_at,
      b.runs_used, b.hosted_ai_bonus, b.free_cv_builds_used, b.free_cv_build_bonus, b.location, b.years, b.role, b.approved, b.is_test
    from base b
    where (ft is null or (ft = 'real' and not b.is_test) or (ft = 'test' and b.is_test))
      and (q is null or b.email ilike like_q or coalesce(b.name, '') ilike like_q)
      and (fb is null or (fb = '-' and b.admin_batch is null) or b.admin_batch = fb)
      and (fs is null or (fs = '-' and b.join_source is null) or b.join_source = fs)
      and (fl is null or (fl = '-' and b.location is null) or lower(b.location) = fl)
      and (fe is null or public.admin_exp_band(b.years) = fe)
      and (fr is null or (fr = '-' and b.role is null) or lower(b.role) = fr)
      and (fa is null
        or (fa = 'recent' and b.last_sign_in_at > now() - interval '7 days')
        or (fa = 'ai' and (b.runs_used > 0 or b.free_cv_builds_used > 0))
        or (fa = 'credits' and (b.hosted_ai_bonus > 0 or b.free_cv_build_bonus > 0))
        or (fa = 'no_cv' and not exists (select 1 from public.cv_documents c where c.user_id = b.user_id)
          and not exists (select 1 from public.profile_versions v where v.user_id = b.user_id)));
end $$;
revoke all on function public.admin_people(jsonb) from public, anon, authenticated;

-- ---------- Mark or unmark one account as a test account, with a line in the change log ----------
create or replace function public.admin_set_test(p_user uuid, p_test boolean) returns void
language plpgsql volatile security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if p_test is null then raise exception 'say test or real'; end if;
  if not exists (select 1 from public.accounts where user_id = p_user)
    or exists (select 1 from public.admin_bin b where b.user_id = p_user) then
    raise exception 'no one to change';
  end if;
  update public.accounts set is_test = p_test where user_id = p_user and is_test is distinct from p_test;
  if found then
    insert into public.admin_log (admin_id, action, target_user, detail)
      values (auth.uid(), 'test_flag', p_user, case when p_test then 'test' else 'real' end);
  end if;
end $$;
revoke all on function public.admin_set_test(uuid, boolean) from public, anon;
grant execute on function public.admin_set_test(uuid, boolean) to authenticated;

-- ---------- Funnel: also takes the 'kind' filter ----------
-- Same as in 20261231120000_admin_funnel.sql, except that the filter passed on includes 'kind'.
create or replace function public.admin_funnel(p_filter jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  f jsonb := jsonb_strip_nulls(jsonb_build_object('batch', p_filter->>'batch', 'source', p_filter->>'source', 'kind', p_filter->>'kind'));
  week timestamptz := now() - interval '7 days';
  r jsonb;
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  with p as (select user_id, last_sign_in_at, approved from public.admin_people(f)),
  s as (
    select p.user_id, p.approved,
      exists (select 1 from public.cv_documents c where c.user_id = p.user_id)
        or exists (select 1 from public.profile_versions v where v.user_id = p.user_id) as cv_in,
      exists (select 1 from public.document_versions d where d.user_id = p.user_id) as prepared,
      exists (select 1 from public.applications a where a.user_id = p.user_id
        and (a.applied_at is not null or a.stage in ('applied', 'interviewing', 'offer', 'on_hold'))) as applied,
      coalesce(p.last_sign_in_at >= week, false)
        or exists (select 1 from public.application_events e where e.user_id = p.user_id and e.created_at >= week)
        or exists (select 1 from public.document_versions d where d.user_id = p.user_id and d.created_at >= week) as active
    from p)
  select jsonb_build_object(
    'signed_up', count(*),
    'cv_in', count(*) filter (where cv_in),
    'approved', count(*) filter (where approved),
    'prepared', count(*) filter (where prepared),
    'applied', count(*) filter (where applied),
    'active_7d', count(*) filter (where active),
    'applications', (select count(*) from public.applications a where a.user_id in (select user_id from p)),
    'applications_applied', (select count(*) from public.applications a where a.user_id in (select user_id from p)
      and (a.applied_at is not null or a.stage in ('applied', 'interviewing', 'offer', 'on_hold'))))
  into r from s;
  return r;
end $$;
revoke all on function public.admin_funnel(jsonb) from public, anon;
grant execute on function public.admin_funnel(jsonb) to authenticated;

-- ---------- Summary: how many accounts are test accounts ----------
-- Same as in 20261228100000_admin_bin.sql, plus 'tests'.
create or replace function public.admin_summary() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return jsonb_build_object(
    'accounts', (select count(*) from public.accounts a where not exists (select 1 from public.admin_bin b where b.user_id = a.user_id)),
    'with_credits', (select count(*) from public.accounts a where (hosted_ai_bonus > 0 or free_cv_build_bonus > 0)
      and not exists (select 1 from public.admin_bin b where b.user_id = a.user_id)),
    'sources', coalesce((select jsonb_object_agg(join_source, n) from (
      select join_source, count(*) n from public.accounts a where join_source is not null
        and not exists (select 1 from public.admin_bin b where b.user_id = a.user_id) group by 1) s), '{}'),
    'calls_today', coalesce((select calls from public.hosted_ai_days where day = current_date), 0),
    'calls_month', coalesce((select sum(calls) from public.hosted_ai_days where day >= date_trunc('month', now())::date), 0),
    'paused', public.hosted_ai_paused(),
    'binned', (select count(*) from public.admin_bin),
    'tests', (select count(*) from public.accounts a where a.is_test
      and not exists (select 1 from public.admin_bin b where b.user_id = a.user_id))
  );
end $$;
