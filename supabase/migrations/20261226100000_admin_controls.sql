-- Admin controls: a pause switch for Job Hunter's AI, extra free CV builds per person, and a
-- change log /admin can read.
--
-- app_settings.hosted_ai_paused stops every new claim on Job Hunter's AI (Prepare and the free CV
-- build) at once, without a redeploy. Candidates' own keys and their AI app keep working.
--
-- accounts.free_cv_build_bonus raises that person's free CV builds: 1 + bonus. It stays until
-- changed. The shared limits (100 calls a day, 1,500 a month) still apply to every build.

create table public.app_settings (
  id boolean primary key default true check (id),
  hosted_ai_paused boolean not null default false,
  updated_at timestamptz not null default now()
);
insert into public.app_settings default values on conflict do nothing;
alter table public.app_settings enable row level security;
revoke all on public.app_settings from public, anon, authenticated;

create function public.hosted_ai_paused() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select hosted_ai_paused from public.app_settings where id), false)
$$;
revoke all on function public.hosted_ai_paused() from public, anon, authenticated;

alter table public.accounts add column if not exists free_cv_build_bonus integer not null default 0;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'accounts_free_cv_build_bonus_range') then
    alter table public.accounts add constraint accounts_free_cv_build_bonus_range check (free_cv_build_bonus between 0 and 20);
  end if;
end $$;

-- As in 20261225100000_beta_credits.sql, except that a pause refuses every claim ('paused').
create or replace function public.hosted_claim_run(p_secret text, p_user uuid, p_cost numeric default 1) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  base_cap constant integer := 5;
  base_calls constant integer := 20;
  day_cap constant integer := 100;
  month_cap constant integer := 1500;
  this_month timestamptz := date_trunc('month', now());
  today date := current_date;
  a public.accounts;
  cap integer;
  calls_cap integer;
  why text;
begin
  if not public.alert_cron_ok(p_secret) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if p_cost is null or p_cost not in (0.25, 1) then raise exception 'unknown run cost'; end if;
  -- One claim at a time, so the shared limits cannot be passed by calls arriving together.
  perform pg_advisory_xact_lock(hashtext('hosted_ai'));
  select * into a from public.accounts where user_id = p_user for update;
  if a.user_id is null then raise exception 'account not found'; end if;
  if public.deletion_pending(p_user) then raise exception 'account is being deleted'; end if;
  cap := base_cap + a.hosted_ai_bonus;
  calls_cap := base_calls + 4 * a.hosted_ai_bonus;

  if a.hosted_ai_period_start < this_month then
    update public.accounts set hosted_ai_used = 0, hosted_ai_calls = 0, hosted_ai_period_start = this_month
      where user_id = p_user returning * into a;
  end if;

  if a.hosted_ai_agreed_at is null then why := 'consent';
  elsif public.hosted_ai_paused() then why := 'paused';
  elsif a.hosted_ai_used + p_cost > cap or a.hosted_ai_calls >= calls_cap then why := 'month';
  elsif coalesce((select calls from public.hosted_ai_days where day = today), 0) >= day_cap
     or coalesce((select sum(calls) from public.hosted_ai_days where day >= this_month::date), 0) >= month_cap then why := 'busy';
  end if;
  if why is not null then
    return jsonb_build_object('ok', false, 'reason', why, 'runs', a.hosted_ai_used, 'cap', cap, 'period_start', a.hosted_ai_period_start);
  end if;

  insert into public.hosted_ai_days as d (day, calls) values (today, 1)
    on conflict (day) do update set calls = d.calls + 1;
  update public.accounts set hosted_ai_used = hosted_ai_used + p_cost, hosted_ai_calls = hosted_ai_calls + 1
    where user_id = p_user returning * into a;
  return jsonb_build_object('ok', true, 'runs', a.hosted_ai_used, 'cap', cap, 'period_start', a.hosted_ai_period_start);
end $$;

-- As in 20261225100000_beta_credits.sql, except that the free builds are 1 + free_cv_build_bonus,
-- and a pause counts as busy: the build is not used, and the candidate is offered their AI app.
create or replace function public.consume_free_cv_build(p_secret text, p_user_id uuid) returns boolean
language plpgsql volatile security definer set search_path = public as $$
declare
  base_calls constant integer := 20;
  day_cap constant integer := 100;
  month_cap constant integer := 1500;
  this_month timestamptz := date_trunc('month', now());
  today date := current_date;
  a public.accounts;
begin
  if not public.alert_cron_ok(p_secret) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  -- The same lock as hosted_claim_run, so the shared limits hold across both.
  perform pg_advisory_xact_lock(hashtext('hosted_ai'));
  select * into a from public.accounts where user_id = p_user_id for update;
  if a.user_id is null then raise exception 'account not found'; end if;
  if public.deletion_pending(p_user_id) then raise exception 'account is being deleted'; end if;

  if a.free_cv_builds_used >= 1 + a.free_cv_build_bonus then return false; end if;
  if a.hosted_ai_agreed_at is null then raise exception 'consent needed'; end if;
  if public.hosted_ai_paused() then raise exception 'hosted ai busy'; end if;

  -- A new month starts the Prepare counts again, exactly as hosted_claim_run does.
  if a.hosted_ai_period_start < this_month then
    update public.accounts set hosted_ai_used = 0, hosted_ai_calls = 0, hosted_ai_period_start = this_month
      where user_id = p_user_id returning * into a;
  end if;
  if a.hosted_ai_calls >= base_calls + 4 * a.hosted_ai_bonus
     or coalesce((select calls from public.hosted_ai_days where day = today), 0) >= day_cap
     or coalesce((select sum(calls) from public.hosted_ai_days where day >= this_month::date), 0) >= month_cap then
    raise exception 'hosted ai busy';
  end if;

  insert into public.hosted_ai_days as d (day, calls) values (today, 1)
    on conflict (day) do update set calls = d.calls + 1;
  update public.accounts set free_cv_builds_used = free_cv_builds_used + 1, hosted_ai_calls = hosted_ai_calls + 1
    where user_id = p_user_id;
  return true;
end $$;

-- Admin: accounts, as before, with CV builds used and extra CV builds. A new column means the old
-- function goes first.
drop function public.admin_list_accounts(text);
create function public.admin_list_accounts(p_search text default null) returns table (
  user_id uuid, email text, name text, provider text, join_source text, created_at timestamptz,
  last_sign_in_at timestamptz, runs_used numeric, bonus integer, period_start timestamptz,
  cv_used integer, cv_bonus integer
)
language plpgsql stable security definer set search_path = public as $$
declare q text := nullif(btrim(coalesce(p_search, '')), '');
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return query
    select u.id, u.email::text,
      nullif(btrim(coalesce(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', '')), ''),
      u.raw_app_meta_data->>'provider', a.join_source, u.created_at, u.last_sign_in_at,
      case when a.hosted_ai_period_start >= date_trunc('month', now()) then a.hosted_ai_used else 0 end,
      a.hosted_ai_bonus, a.hosted_ai_period_start, a.free_cv_builds_used, a.free_cv_build_bonus
    from public.accounts a join auth.users u on u.id = a.user_id
    where q is null
       or u.email ilike '%' || replace(replace(q, '%', '\%'), '_', '\_') || '%'
       or coalesce(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', '') ilike '%' || replace(replace(q, '%', '\%'), '_', '\_') || '%'
    order by u.created_at desc
    limit 200;
end $$;
revoke all on function public.admin_list_accounts(text) from public, anon;
grant execute on function public.admin_list_accounts(text) to authenticated;

-- Admin: totals, as before, and whether Job Hunter's AI is paused.
create or replace function public.admin_summary() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return jsonb_build_object(
    'accounts', (select count(*) from public.accounts),
    'with_credits', (select count(*) from public.accounts where hosted_ai_bonus > 0 or free_cv_build_bonus > 0),
    'sources', coalesce((select jsonb_object_agg(join_source, n) from (
      select join_source, count(*) n from public.accounts where join_source is not null group by 1) s), '{}'),
    'calls_today', coalesce((select calls from public.hosted_ai_days where day = current_date), 0),
    'calls_month', coalesce((select sum(calls) from public.hosted_ai_days where day >= date_trunc('month', now())::date), 0),
    'paused', public.hosted_ai_paused()
  );
end $$;

-- Admin: pause or resume Job Hunter's AI for everyone. Returns the new state.
create function public.admin_set_ai_paused(p_paused boolean) returns boolean
language plpgsql volatile security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if p_paused is null then raise exception 'pause or resume'; end if;
  update public.app_settings set hosted_ai_paused = p_paused, updated_at = now() where id;
  insert into public.admin_log (admin_id, action) values (auth.uid(), case when p_paused then 'pause' else 'resume' end);
  return p_paused;
end $$;
revoke all on function public.admin_set_ai_paused(boolean) from public, anon;
grant execute on function public.admin_set_ai_paused(boolean) to authenticated;

-- Admin: give (+1) or take back (-1) an extra free CV build. Returns the new extra, 0 to 20.
create function public.admin_change_cv_bonus(p_user uuid, p_delta integer) returns integer
language plpgsql volatile security definer set search_path = public as $$
declare b integer;
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if p_delta is null or p_delta not in (1, -1) then raise exception 'give or take 1 CV build at a time'; end if;
  update public.accounts set free_cv_build_bonus = greatest(0, least(20, free_cv_build_bonus + p_delta))
    where user_id = p_user returning free_cv_build_bonus into b;
  if not found then raise exception 'account not found'; end if;
  insert into public.admin_log (admin_id, action, target_user, amount) values (auth.uid(), 'cv_bonus', p_user, p_delta);
  return b;
end $$;
revoke all on function public.admin_change_cv_bonus(uuid, integer) from public, anon;
grant execute on function public.admin_change_cv_bonus(uuid, integer) to authenticated;

-- Admin: the latest changes, newest first, with the email of who made them and who they were for.
create function public.admin_list_log(p_limit integer default 50) returns table (
  at timestamptz, action text, amount integer, admin_email text, target_email text, target_name text
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return query
    select l.at, l.action, l.amount, b.email::text, t.email::text,
      nullif(btrim(coalesce(t.raw_user_meta_data->>'full_name', t.raw_user_meta_data->>'name', '')), '')
    from public.admin_log l
      left join auth.users b on b.id = l.admin_id
      left join auth.users t on t.id = l.target_user
    order by l.at desc, l.id desc
    limit greatest(1, least(200, coalesce(p_limit, 50)));
end $$;
revoke all on function public.admin_list_log(integer) from public, anon;
grant execute on function public.admin_list_log(integer) to authenticated;
