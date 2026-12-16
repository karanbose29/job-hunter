-- Beta credits: Job Hunter stays open to everyone, and the founder gives chosen beta users more
-- Prepare runs on Job Hunter's AI, 5 at a time, from /admin.
--
-- accounts.hosted_ai_bonus raises that person's monthly allowance: 5 + bonus applications, and
-- 20 + 4 × bonus calls (the same 4 calls an application allows everyone). It stays until changed.
-- The shared limits (100 calls a day, 1,500 a month for everyone) do not change, so the total
-- spend on Job Hunter's AI stays bounded however many runs are given.
--
-- accounts.join_source keeps the /join/<group> link a person signed up from, so /admin shows which
-- WhatsApp groups bring people.
--
-- Admins are listed in app_admins, added by hand in the SQL editor:
--   insert into public.app_admins (user_id) values ('<your user id>');

alter table public.accounts
  add column if not exists hosted_ai_bonus integer not null default 0,
  add column if not exists join_source text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'accounts_hosted_ai_bonus_range') then
    alter table public.accounts add constraint accounts_hosted_ai_bonus_range check (hosted_ai_bonus between 0 and 100);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'accounts_join_source_format') then
    alter table public.accounts add constraint accounts_join_source_format check (join_source ~ '^[a-z0-9-]{1,60}$');
  end if;
end $$;

-- Who can open /admin.
create table public.app_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  added_at timestamptz not null default now()
);

-- Every change an admin makes. Ids and amounts only, no names or emails.
create table public.admin_log (
  id bigint generated always as identity primary key,
  admin_id uuid references auth.users (id) on delete set null,
  action text not null,
  target_user uuid,
  amount integer,
  at timestamptz not null default now()
);

alter table public.app_admins enable row level security;
alter table public.admin_log enable row level security;
revoke all on public.app_admins, public.admin_log from public, anon, authenticated;

create function public.join_source_normal(p text) returns text
language sql immutable set search_path = public as $$
  select nullif(left(regexp_replace(lower(btrim(coalesce(p, ''))), '[^a-z0-9-]', '', 'g'), 60), '')
$$;

-- Email sign-ups carry the group in their metadata. (Runs after on_auth_user_created, which makes
-- the accounts row: triggers on the same event run in name order.)
create function public.handle_new_user_join_source() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.accounts set join_source = public.join_source_normal(new.raw_user_meta_data->>'join_source')
    where user_id = new.id and join_source is null;
  return new;
end $$;
revoke all on function public.handle_new_user_join_source() from public, anon, authenticated;
create trigger on_auth_user_created_join_source after insert on auth.users
  for each row execute function public.handle_new_user_join_source();

-- Google and LinkedIn sign-ups cannot carry it, so /auth/confirm hands over the group the browser
-- kept from the /join link. Recorded once, and only for an account made in the last day, so an
-- old account opening a link later is not counted.
create function public.claim_join_source(p_source text) returns void
language plpgsql volatile security definer set search_path = public, auth as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'not signed in' using errcode = 'insufficient_privilege'; end if;
  update public.accounts a set join_source = public.join_source_normal(p_source)
    where a.user_id = me and a.join_source is null
      and exists (select 1 from auth.users u where u.id = me and u.created_at > now() - interval '1 day');
end $$;
revoke all on function public.claim_join_source(text) from public, anon;
grant execute on function public.claim_join_source(text) to authenticated;

-- The monthly allowance on Job Hunter's AI, with any beta credits. Same as in
-- 20261221100000_hosted_ai.sql and 20261222100000_cv_builder_quota.sql, except that the
-- candidate's application and call limits include hosted_ai_bonus.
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

  if a.free_cv_builds_used >= 1 then return false; end if;
  if a.hosted_ai_agreed_at is null then raise exception 'consent needed'; end if;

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

-- Admin: whether the signed-in user is one.
create function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.app_admins where user_id = auth.uid())
$$;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-- Admin: accounts, newest first, optionally matching an email or name, with only what is needed
-- to give credits: no CVs, profiles or letters.
create function public.admin_list_accounts(p_search text default null) returns table (
  user_id uuid, email text, name text, provider text, join_source text, created_at timestamptz,
  last_sign_in_at timestamptz, runs_used numeric, bonus integer, period_start timestamptz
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
      a.hosted_ai_bonus, a.hosted_ai_period_start
    from public.accounts a join auth.users u on u.id = a.user_id
    where q is null
       or u.email ilike '%' || replace(replace(q, '%', '\%'), '_', '\_') || '%'
       or coalesce(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', '') ilike '%' || replace(replace(q, '%', '\%'), '_', '\_') || '%'
    order by u.created_at desc
    limit 200;
end $$;
revoke all on function public.admin_list_accounts(text) from public, anon;
grant execute on function public.admin_list_accounts(text) to authenticated;

-- Admin: totals for the top of /admin.
create function public.admin_summary() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return jsonb_build_object(
    'accounts', (select count(*) from public.accounts),
    'with_credits', (select count(*) from public.accounts where hosted_ai_bonus > 0),
    'sources', coalesce((select jsonb_object_agg(join_source, n) from (
      select join_source, count(*) n from public.accounts where join_source is not null group by 1) s), '{}'),
    'calls_today', coalesce((select calls from public.hosted_ai_days where day = current_date), 0),
    'calls_month', coalesce((select sum(calls) from public.hosted_ai_days where day >= date_trunc('month', now())::date), 0)
  );
end $$;
revoke all on function public.admin_summary() from public, anon;
grant execute on function public.admin_summary() to authenticated;

-- Admin: give (+5) or take back (-5) beta credits. Returns the new bonus, never below 0.
create function public.admin_change_bonus(p_user uuid, p_delta integer) returns integer
language plpgsql volatile security definer set search_path = public as $$
declare me uuid := auth.uid(); b integer;
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if p_delta is null or p_delta not in (5, -5) then raise exception 'give or take 5 runs at a time'; end if;
  update public.accounts set hosted_ai_bonus = greatest(0, least(100, hosted_ai_bonus + p_delta))
    where user_id = p_user returning hosted_ai_bonus into b;
  if not found then raise exception 'account not found'; end if;
  insert into public.admin_log (admin_id, action, target_user, amount) values (me, 'bonus', p_user, p_delta);
  return b;
end $$;
revoke all on function public.admin_change_bonus(uuid, integer) from public, anon;
grant execute on function public.admin_change_bonus(uuid, integer) to authenticated;
