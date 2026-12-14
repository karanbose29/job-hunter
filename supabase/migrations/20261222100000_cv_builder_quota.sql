-- One free CV build for each account, on Job Hunter's own AI key.
--
-- accounts.free_cv_builds_used is 0 or 1. The candidate can read it (owner_select) and only the two
-- functions here change it. Like hosted_claim_run, the server calls them with the public key and
-- the cron secret, so a signed-in browser can neither use up nor hand back a build.
--
-- A build is a call on the same key as Prepare, so it also counts towards the limits in
-- 20261221100000: 20 calls a month for each candidate, and 100 a day and 1,500 a month for everyone.
-- A failed build is handed back; its call is not, which is what stops endless retries.
--
-- Safe to run twice.

alter table public.accounts
  add column if not exists free_cv_builds_used integer not null default 0;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'accounts_free_cv_builds_nonneg') then
    alter table public.accounts add constraint accounts_free_cv_builds_nonneg check (free_cv_builds_used >= 0);
  end if;
end $$;

-- Take the free build: true when it was free and is now taken, false when it was already used.
-- Raises 'consent needed' (the candidate has not agreed to Job Hunter's AI) or 'hosted ai busy'
-- (a shared or monthly call limit is reached); nothing is counted then.
create or replace function public.consume_free_cv_build(p_secret text, p_user_id uuid) returns boolean
language plpgsql volatile security definer set search_path = public as $$
declare
  calls_cap constant integer := 20;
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
  if a.hosted_ai_calls >= calls_cap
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
revoke all on function public.consume_free_cv_build(text, uuid) from public, authenticated;
grant execute on function public.consume_free_cv_build(text, uuid) to anon;

-- Hand back a build that produced no CV. Returns whether there was one to hand back.
create or replace function public.release_free_cv_build(p_secret text, p_user_id uuid) returns boolean
language plpgsql volatile security definer set search_path = public as $$
begin
  if not public.alert_cron_ok(p_secret) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if public.deletion_pending(p_user_id) then return false; end if;
  update public.accounts set free_cv_builds_used = free_cv_builds_used - 1
    where user_id = p_user_id and free_cv_builds_used > 0;
  return found;
end $$;
revoke all on function public.release_free_cv_build(text, uuid) from public, authenticated;
grant execute on function public.release_free_cv_build(text, uuid) to anon;
