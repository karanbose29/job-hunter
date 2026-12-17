-- What Job Hunter's own AI costs: one row per call to the provider, with its action, provider,
-- model, tokens and run units, and an estimated cost from prices the admin enters on /admin.
--
-- hosted_ai_calls holds no user id and nothing a candidate wrote: only counts, so it says nothing
-- about anyone and nothing needs deleting with an account. The server writes it with the cron
-- secret, like hosted_claim_run; only admins read it, through admin_ai_usage.
-- hosted_ai_days stays the count the limits use. Calls before this migration are only there.
-- Prices (US$ per million tokens) and the prepaid budget live in app_settings. The cost is an
-- estimate: it leaves out cached-input discounts and anything the provider bills differently.
-- Safe to run twice.

create table if not exists public.hosted_ai_calls (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  kind text not null check (kind in ('prepare', 'adapt', 'cv_build', 'cv_improve', 'test')),
  provider text not null check (provider in ('gemini', 'openai', 'anthropic', 'openrouter')),
  model text not null check (model ~ '^[A-Za-z0-9._:/-]{1,120}$'),
  units numeric(4,2) not null default 0 check (units between 0 and 1),
  input_tokens integer check (input_tokens >= 0),
  output_tokens integer check (output_tokens >= 0),
  ok boolean not null
);
create index if not exists hosted_ai_calls_at_idx on public.hosted_ai_calls (at);
alter table public.hosted_ai_calls enable row level security;
revoke all on public.hosted_ai_calls from public, anon, authenticated;

alter table public.app_settings
  add column if not exists ai_prices jsonb not null default '{}'::jsonb,
  add column if not exists ai_budget_usd numeric(9,2) not null default 20,
  add column if not exists ai_budget_since date not null default current_date;

-- The server records one call. It never stops a run: the caller ignores a failure here.
create or replace function public.hosted_record_call(p_secret text, p_kind text, p_provider text, p_model text,
  p_units numeric, p_input integer, p_output integer, p_ok boolean) returns void
language plpgsql volatile security definer set search_path = public as $$
begin
  if not public.alert_cron_ok(p_secret) then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  insert into public.hosted_ai_calls (kind, provider, model, units, input_tokens, output_tokens, ok)
    values (p_kind, p_provider, p_model, coalesce(p_units, 0), p_input, p_output, coalesce(p_ok, false));
end $$;
revoke all on function public.hosted_record_call(text, text, text, text, numeric, integer, integer, boolean) from public, authenticated;
grant execute on function public.hosted_record_call(text, text, text, text, numeric, integer, integer, boolean) to anon;

-- Estimated US$ for some tokens of one model, or null when no price is set for it.
create or replace function public.ai_call_cost(p_prices jsonb, p_provider text, p_model text, p_in integer, p_out integer) returns numeric
language sql immutable set search_path = public as $$
  select case when p_prices ? (p_provider || ' ' || p_model) then
    (coalesce(p_in, 0) * (p_prices -> (p_provider || ' ' || p_model) ->> 'in')::numeric
     + coalesce(p_out, 0) * (p_prices -> (p_provider || ' ' || p_model) ->> 'out')::numeric) / 1000000
  end
$$;

-- Today, the last 7 days, this month and all time, by action, with tokens and estimated cost; the
-- budget and what has been spent since it started; the prices set; and when recording began.
create or replace function public.admin_ai_usage() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  s public.app_settings;
  today date := current_date;
  res jsonb := '[]'::jsonb;
  w record;
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  select * into s from public.app_settings limit 1;
  for w in select * from (values ('today', today), ('week', today - 6), ('month', date_trunc('month', today)::date), ('total', null::date)) v(key, since) loop
    res := res || jsonb_build_array((
      select jsonb_build_object(
        'key', w.key,
        'counted', (select coalesce(sum(d.calls), 0) from public.hosted_ai_days d where w.since is null or d.day >= w.since),
        'calls', count(c.id),
        'failed', count(c.id) filter (where not c.ok),
        'units', coalesce(sum(c.units), 0),
        'input', coalesce(sum(c.input_tokens), 0),
        'output', coalesce(sum(c.output_tokens), 0),
        'cost', coalesce(sum(public.ai_call_cost(s.ai_prices, c.provider, c.model, c.input_tokens, c.output_tokens)), 0),
        'unpriced', count(c.id) filter (where public.ai_call_cost(s.ai_prices, c.provider, c.model, c.input_tokens, c.output_tokens) is null and (c.input_tokens is not null or c.output_tokens is not null)),
        'by_kind', coalesce((select jsonb_object_agg(k.kind, jsonb_build_object('calls', k.n, 'units', k.u)) from (
            select c2.kind, count(*) n, sum(c2.units) u from public.hosted_ai_calls c2
            where w.since is null or c2.at >= w.since group by c2.kind) k), '{}'::jsonb))
      from public.hosted_ai_calls c where w.since is null or c.at >= w.since));
  end loop;
  return jsonb_build_object(
    'windows', res,
    'budget', jsonb_build_object('amount', s.ai_budget_usd, 'since', s.ai_budget_since,
      'spent', (select coalesce(sum(public.ai_call_cost(s.ai_prices, c.provider, c.model, c.input_tokens, c.output_tokens)), 0)
        from public.hosted_ai_calls c where c.at >= s.ai_budget_since),
      'unpriced', (select count(*) from public.hosted_ai_calls c where c.at >= s.ai_budget_since
        and public.ai_call_cost(s.ai_prices, c.provider, c.model, c.input_tokens, c.output_tokens) is null
        and (c.input_tokens is not null or c.output_tokens is not null))),
    'prices', s.ai_prices,
    'models', coalesce((select jsonb_agg(distinct c.provider || ' ' || c.model) from public.hosted_ai_calls c), '[]'::jsonb),
    'recorded_since', (select min(at) from public.hosted_ai_calls));
end $$;
revoke all on function public.admin_ai_usage() from public, anon;
grant execute on function public.admin_ai_usage() to authenticated;

-- Set or clear (both null) the price of one model, in US$ per million input and output tokens.
create or replace function public.admin_set_ai_price(p_provider text, p_model text, p_in numeric, p_out numeric) returns void
language plpgsql volatile security definer set search_path = public as $$
declare k text := p_provider || ' ' || p_model;
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if p_provider is null or p_provider not in ('gemini', 'openai', 'anthropic', 'openrouter') then raise exception 'unknown provider'; end if;
  if p_model is null or p_model !~ '^[A-Za-z0-9._:/-]{1,120}$' then raise exception 'bad model id'; end if;
  if (p_in is null) <> (p_out is null) then raise exception 'give both prices'; end if;
  if p_in is not null and (p_in not between 0 and 1000 or p_out not between 0 and 1000) then raise exception 'price out of range'; end if;
  update public.app_settings set updated_at = now(), ai_prices = case when p_in is null then ai_prices - k
    else ai_prices || jsonb_build_object(k, jsonb_build_object('in', p_in, 'out', p_out)) end where id;
  insert into public.admin_log (admin_id, action, detail)
    values (auth.uid(), 'ai_price', k || case when p_in is null then '' else ' ' || p_in || ' ' || p_out end);
end $$;
revoke all on function public.admin_set_ai_price(text, text, numeric, numeric) from public, anon;
grant execute on function public.admin_set_ai_price(text, text, numeric, numeric) to authenticated;

-- The prepaid budget in US$ and the day it started; spend is counted from that day.
create or replace function public.admin_set_ai_budget(p_amount numeric, p_since date) returns void
language plpgsql volatile security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if p_amount is null or p_amount not between 0 and 100000 then raise exception 'budget out of range'; end if;
  if p_since is null or p_since > current_date or p_since < date '2026-01-01' then raise exception 'bad start date'; end if;
  update public.app_settings set ai_budget_usd = round(p_amount, 2), ai_budget_since = p_since, updated_at = now() where id;
  insert into public.admin_log (admin_id, action, detail) values (auth.uid(), 'ai_budget', round(p_amount, 2) || ' ' || p_since);
end $$;
revoke all on function public.admin_set_ai_budget(numeric, date) from public, anon;
grant execute on function public.admin_set_ai_budget(numeric, date) to authenticated;
