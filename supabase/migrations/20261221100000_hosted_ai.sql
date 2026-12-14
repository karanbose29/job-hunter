-- Preparing applications on Job Hunter's own AI key, with no setup for the candidate.
--
-- Job Hunter pays for these calls, so the limits live here and not only in the app:
--   - 5 applications a month for each candidate (adapting one counts as 0.25);
--   - 20 calls a month for each candidate, counting failed ones, so retrying cannot run up a bill;
--   - 100 calls a day and 1,500 a month for everyone together.
-- A failed call hands back the candidate's application but never the call, which may have cost money.
-- Nothing is sent until the candidate has agreed to it (hosted_ai_agreed_at).
--
-- These counts are separate from monthly_agent_runs, which is for the candidate's own key.
-- Safe to run twice.

alter table public.accounts
  add column if not exists hosted_ai_agreed_at timestamptz,
  add column if not exists hosted_ai_used numeric(6,2) not null default 0,
  add column if not exists hosted_ai_calls integer not null default 0,
  add column if not exists hosted_ai_period_start timestamptz not null default date_trunc('month', now());

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'accounts_hosted_ai_nonneg') then
    alter table public.accounts add constraint accounts_hosted_ai_nonneg check (hosted_ai_used >= 0 and hosted_ai_calls >= 0);
  end if;
end $$;

-- Calls a day for everyone together. No user data, and no access through the API.
create table if not exists public.hosted_ai_days (
  day date primary key,
  calls integer not null default 0 check (calls >= 0)
);
alter table public.hosted_ai_days enable row level security;
revoke all on public.hosted_ai_days from public, anon, authenticated;

-- The candidate agrees to, or stops, their facts being sent to Job Hunter's AI provider.
create or replace function public.set_hosted_ai_agreed(p_agreed boolean) returns timestamptz
language plpgsql volatile security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  at timestamptz;
begin
  if me is null then raise exception 'not signed in' using errcode = 'insufficient_privilege'; end if;
  if p_agreed is null then raise exception 'say yes or no'; end if;
  if public.deletion_pending(me) then raise exception 'account is being deleted'; end if;
  update public.accounts
    set hosted_ai_agreed_at = case when p_agreed then coalesce(hosted_ai_agreed_at, now()) end
    where user_id = me returning hosted_ai_agreed_at into at;
  if not found then raise exception 'account not found'; end if;
  return at;
end $$;
revoke all on function public.set_hosted_ai_agreed(boolean) from public, anon;
grant execute on function public.set_hosted_ai_agreed(boolean) to authenticated;

-- Claim one application (1) or an adaptation (0.25), and one call. Returns {ok, reason, runs, cap,
-- period_start}; when ok is false nothing is counted and reason is 'consent', 'month' (this
-- candidate's allowance or calls are used up) or 'busy' (everyone's limit is reached).
create or replace function public.hosted_claim_run(p_secret text, p_user uuid, p_cost numeric default 1) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  cap constant integer := 5;
  calls_cap constant integer := 20;
  day_cap constant integer := 100;
  month_cap constant integer := 1500;
  this_month timestamptz := date_trunc('month', now());
  today date := current_date;
  a public.accounts;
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
revoke all on function public.hosted_claim_run(text, uuid, numeric) from public, authenticated;
grant execute on function public.hosted_claim_run(text, uuid, numeric) to anon;

-- Hand back the application a failed call claimed, only within its month. The call stays counted.
create or replace function public.hosted_release_run(p_secret text, p_user uuid, p_period_start timestamptz, p_cost numeric default 1) returns boolean
language plpgsql volatile security definer set search_path = public as $$
begin
  if not public.alert_cron_ok(p_secret) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if p_cost is null or p_cost not in (0.25, 1) then raise exception 'unknown run cost'; end if;
  if public.deletion_pending(p_user) then return false; end if;
  update public.accounts set hosted_ai_used = greatest(0, hosted_ai_used - p_cost)
    where user_id = p_user and hosted_ai_period_start = p_period_start and hosted_ai_used > 0;
  return found;
end $$;
revoke all on function public.hosted_release_run(text, uuid, timestamptz, numeric) from public, authenticated;
grant execute on function public.hosted_release_run(text, uuid, timestamptz, numeric) to anon;
