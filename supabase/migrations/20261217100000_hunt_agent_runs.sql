-- Hunt Agent runs: a monthly allowance of agent runs on the candidate's own AI key.
--
-- accounts.monthly_agent_runs and accounts.quota_period_start (20261214100000) are readable by
-- the candidate and writable only by server-side functions. These two functions are the only
-- writers. Like the scheduled jobs, the server calls them with the public key and the cron
-- secret, so production needs no service-role key and a signed-in browser cannot change its own
-- count.
--
-- A run is claimed before the provider is called and handed back if the call fails, so two runs
-- started at once cannot both pass the cap, and a failed call does not use up the allowance.
--
-- Safe to run twice.

-- Claim one run for this month. A count from an earlier month starts again at 0 first.
-- Returns {ok, runs, cap, period_start}: ok is false (and nothing changes) when the cap is reached.
create or replace function public.hunt_claim_run(p_secret text, p_user uuid) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  cap constant integer := 25;
  this_month timestamptz := date_trunc('month', now());
  a public.accounts;
begin
  if not public.alert_cron_ok(p_secret) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  select * into a from public.accounts where user_id = p_user for update;
  if a.user_id is null then raise exception 'account not found'; end if;
  if public.deletion_pending(p_user) then raise exception 'account is being deleted'; end if;

  if a.quota_period_start < this_month then
    update public.accounts set monthly_agent_runs = 0, quota_period_start = this_month
      where user_id = p_user returning * into a;
  end if;
  if a.monthly_agent_runs >= cap then
    return jsonb_build_object('ok', false, 'runs', a.monthly_agent_runs, 'cap', cap, 'period_start', a.quota_period_start);
  end if;
  update public.accounts set monthly_agent_runs = monthly_agent_runs + 1
    where user_id = p_user returning * into a;
  return jsonb_build_object('ok', true, 'runs', a.monthly_agent_runs, 'cap', cap, 'period_start', a.quota_period_start);
end $$;
revoke all on function public.hunt_claim_run(text, uuid) from public, authenticated;
grant execute on function public.hunt_claim_run(text, uuid) to anon;

-- Hand back a run whose provider call failed. Only within the month it was claimed in, and
-- never below 0. Returns whether a run was handed back.
create or replace function public.hunt_release_run(p_secret text, p_user uuid, p_period_start timestamptz) returns boolean
language plpgsql volatile security definer set search_path = public as $$
begin
  if not public.alert_cron_ok(p_secret) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if public.deletion_pending(p_user) then return false; end if;
  update public.accounts set monthly_agent_runs = monthly_agent_runs - 1
    where user_id = p_user and quota_period_start = p_period_start and monthly_agent_runs > 0;
  return found;
end $$;
revoke all on function public.hunt_release_run(text, uuid, timestamptz) from public, authenticated;
grant execute on function public.hunt_release_run(text, uuid, timestamptz) to anon;
