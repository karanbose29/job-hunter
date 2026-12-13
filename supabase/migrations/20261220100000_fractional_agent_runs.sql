-- Part runs: adapting a similar package costs a quarter of an agent run.
--
-- accounts.monthly_agent_runs becomes numeric(6,2), so 3 runs and one adaptation is 3.25.
-- Whole numbers already stored keep their value. hunt_claim_run() and hunt_release_run() take the
-- cost as a last parameter that defaults to 1, so a server that does not send it works as before.
-- The old versions are dropped first: beside the new ones, a call without a cost would be ambiguous.
--
-- Safe to run twice.

do $$
begin
  if (select data_type from information_schema.columns
      where table_schema = 'public' and table_name = 'accounts' and column_name = 'monthly_agent_runs') = 'integer' then
    alter table public.accounts alter column monthly_agent_runs type numeric(6,2);
  end if;
end $$;

drop function if exists public.hunt_claim_run(text, uuid);
drop function if exists public.hunt_release_run(text, uuid, timestamptz);

-- Claim a run (1) or a quarter of one (0.25) for this month. A count from an earlier month starts
-- again at 0 first. Returns {ok, runs, cap, period_start}: ok is false (and nothing changes) when
-- the cost does not fit under the cap.
create or replace function public.hunt_claim_run(p_secret text, p_user uuid, p_cost numeric default 1) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  cap constant integer := 25;
  this_month timestamptz := date_trunc('month', now());
  a public.accounts;
begin
  if not public.alert_cron_ok(p_secret) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if p_cost is null or p_cost not in (0.25, 1) then raise exception 'unknown run cost'; end if;
  select * into a from public.accounts where user_id = p_user for update;
  if a.user_id is null then raise exception 'account not found'; end if;
  if public.deletion_pending(p_user) then raise exception 'account is being deleted'; end if;

  if a.quota_period_start < this_month then
    update public.accounts set monthly_agent_runs = 0, quota_period_start = this_month
      where user_id = p_user returning * into a;
  end if;
  if a.monthly_agent_runs + p_cost > cap then
    return jsonb_build_object('ok', false, 'runs', a.monthly_agent_runs, 'cap', cap, 'period_start', a.quota_period_start);
  end if;
  update public.accounts set monthly_agent_runs = monthly_agent_runs + p_cost
    where user_id = p_user returning * into a;
  return jsonb_build_object('ok', true, 'runs', a.monthly_agent_runs, 'cap', cap, 'period_start', a.quota_period_start);
end $$;
revoke all on function public.hunt_claim_run(text, uuid, numeric) from public, authenticated;
grant execute on function public.hunt_claim_run(text, uuid, numeric) to anon;

-- Hand back what a failed provider call claimed. Only within the month it was claimed in, and
-- never below 0. Returns whether anything was handed back.
create or replace function public.hunt_release_run(p_secret text, p_user uuid, p_period_start timestamptz, p_cost numeric default 1) returns boolean
language plpgsql volatile security definer set search_path = public as $$
begin
  if not public.alert_cron_ok(p_secret) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if p_cost is null or p_cost not in (0.25, 1) then raise exception 'unknown run cost'; end if;
  if public.deletion_pending(p_user) then return false; end if;
  update public.accounts set monthly_agent_runs = greatest(0, monthly_agent_runs - p_cost)
    where user_id = p_user and quota_period_start = p_period_start and monthly_agent_runs > 0;
  return found;
end $$;
revoke all on function public.hunt_release_run(text, uuid, timestamptz, numeric) from public, authenticated;
grant execute on function public.hunt_release_run(text, uuid, timestamptz, numeric) to anon;
