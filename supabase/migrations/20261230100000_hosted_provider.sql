-- Job Hunter's AI on a provider chosen from /admin: Gemini, OpenAI, Anthropic or OpenRouter, and a
-- model. Each provider's key is a server setting (HOSTED_<PROVIDER>_API_KEY); /admin refuses a
-- provider whose key is not set.
--
-- Candidates agree to a company, not to "an AI provider": accounts.hosted_ai_agreed_providers lists
-- the providers each person agreed to. After a switch, anyone who has not agreed to the new provider
-- is asked again before anything is sent. Everyone who agreed before this migration agreed to Gemini.

alter table public.app_settings
  add column if not exists hosted_provider text not null default 'gemini',
  add column if not exists hosted_model text not null default 'gemini-3.5-flash-lite';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'app_settings_hosted_provider_known') then
    alter table public.app_settings add constraint app_settings_hosted_provider_known
      check (hosted_provider in ('gemini', 'openai', 'anthropic', 'openrouter'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'app_settings_hosted_model_format') then
    alter table public.app_settings add constraint app_settings_hosted_model_format
      check (hosted_model ~ '^[A-Za-z0-9._:/-]{1,120}$');
  end if;
end $$;

alter table public.accounts add column if not exists hosted_ai_agreed_providers text[] not null default '{}';
update public.accounts set hosted_ai_agreed_providers = array['gemini']
  where hosted_ai_agreed_at is not null and hosted_ai_agreed_providers = '{}';

-- Which provider and model Job Hunter's AI uses now. Not secret: every page that names the provider reads it.
create function public.hosted_engine() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select jsonb_build_object('provider', hosted_provider, 'model', hosted_model) from public.app_settings where id),
    jsonb_build_object('provider', 'gemini', 'model', 'gemini-3.5-flash-lite'));
$$;
revoke all on function public.hosted_engine() from public;
grant execute on function public.hosted_engine() to anon, authenticated;

create function public.hosted_provider_now() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select hosted_provider from public.app_settings where id), 'gemini');
$$;
revoke all on function public.hosted_provider_now() from public, anon, authenticated;

-- Agreeing records the provider in use now; saying no clears every agreement.
create or replace function public.set_hosted_ai_agreed(p_agreed boolean) returns timestamptz
language plpgsql volatile security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  at timestamptz;
  now_provider text := public.hosted_provider_now();
begin
  if me is null then raise exception 'not signed in' using errcode = 'insufficient_privilege'; end if;
  if p_agreed is null then raise exception 'say yes or no'; end if;
  if public.deletion_pending(me) then raise exception 'account is being deleted'; end if;
  update public.accounts
    set hosted_ai_agreed_at = case when p_agreed then coalesce(hosted_ai_agreed_at, now()) end,
        hosted_ai_agreed_providers = case when p_agreed
          then (select array(select distinct x from unnest(hosted_ai_agreed_providers || now_provider) x order by 1))
          else '{}' end
    where user_id = me returning hosted_ai_agreed_at into at;
  if not found then raise exception 'account not found'; end if;
  return at;
end $$;

-- As in 20261226100000_admin_controls.sql, except that consent means agreeing to the provider in
-- use now, and the reply names the provider and model the caller must use.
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
  engine jsonb;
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
  engine := public.hosted_engine();

  if a.hosted_ai_period_start < this_month then
    update public.accounts set hosted_ai_used = 0, hosted_ai_calls = 0, hosted_ai_period_start = this_month
      where user_id = p_user returning * into a;
  end if;

  if a.hosted_ai_agreed_at is null or not (engine->>'provider' = any(a.hosted_ai_agreed_providers)) then why := 'consent';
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
  return jsonb_build_object('ok', true, 'runs', a.hosted_ai_used, 'cap', cap, 'period_start', a.hosted_ai_period_start,
    'provider', engine->>'provider', 'model', engine->>'model');
end $$;

-- As in 20261226100000_admin_controls.sql, except that consent means agreeing to the provider in use now.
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
  if a.hosted_ai_agreed_at is null or not (public.hosted_provider_now() = any(a.hosted_ai_agreed_providers)) then
    raise exception 'consent needed';
  end if;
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

-- Admin: switch the provider and model. The app checks the model is one offered for the provider
-- and that its key is set; this records the switch and logs it.
create function public.admin_set_hosted_engine(p_provider text, p_model text) returns void
language plpgsql volatile security definer set search_path = public as $$
declare old jsonb := public.hosted_engine();
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if p_provider is null or p_provider not in ('gemini', 'openai', 'anthropic', 'openrouter') then raise exception 'unknown provider'; end if;
  if p_model is null or p_model !~ '^[A-Za-z0-9._:/-]{1,120}$' then raise exception 'bad model id'; end if;
  if old->>'provider' = p_provider and old->>'model' = p_model then raise exception 'already in use'; end if;
  update public.app_settings set hosted_provider = p_provider, hosted_model = p_model, updated_at = now() where id;
  insert into public.admin_log (admin_id, action, detail) values (auth.uid(), 'engine', p_provider || ' ' || p_model);
end $$;
revoke all on function public.admin_set_hosted_engine(text, text) from public, anon;
grant execute on function public.admin_set_hosted_engine(text, text) to authenticated;
