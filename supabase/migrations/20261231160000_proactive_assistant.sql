-- Proactive assistant, part 1: the dashboard's to-do list is worked out from the board by rules
-- (src/lib/assistant.ts, no AI). This adds only what rules cannot work out:
--   * when the candidate's next interview is, so prep and thank-you reminders come at the right time;
--   * what the candidate did with a suggestion (snoozed, dismissed, done), so it stays out of the way;
--   * the companies they want to hear about first.
--
-- Additive and safe to run twice. The live app keeps working before its code is merged: it reads none
-- of this.

-- When the next interview is, as the candidate enters it. Null when they have not said.
alter table public.applications add column if not exists interview_at timestamptz;

-- Set or clear the interview time and log it, like set_interview_round.
create or replace function public.set_interview_at(p_application_id uuid, p_at timestamptz) returns public.applications
language plpgsql security invoker set search_path = public as $$
declare app public.applications;
begin
  select * into app from public.applications where id = p_application_id and user_id = (select auth.uid()) for update;
  if not found then raise exception 'application not found'; end if;
  if app.interview_at is not distinct from p_at then return app; end if;
  update public.applications set interview_at = p_at, updated_at = now() where id = app.id returning * into app;
  insert into public.application_events (user_id, application_id, kind, from_stage, to_stage, provenance, detail)
    values (app.user_id, app.id, 'interview_time_changed', app.stage, app.stage, 'manual', '{}'::jsonb);
  return app;
end $$;
revoke all on function public.set_interview_at(uuid, timestamptz) from public, anon;
grant execute on function public.set_interview_at(uuid, timestamptz) to authenticated;

-- What the candidate did with a suggestion. A suggestion with no row is open. The key names the
-- suggestion and the moment it is about (for example the follow-up clock), so when that moment
-- moves on, the next suggestion is new and shows again.
create table if not exists public.assistant_actions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  action_key text not null check (length(action_key) between 1 and 200),
  action_type text not null check (action_type in
    ('interview_date', 'interview_prep', 'thank_you', 'follow_up', 'find_contact', 'ghosted', 'stalled_ready', 'watchlist_role')),
  application_id uuid references public.applications (id) on delete cascade,
  found_job_id uuid references public.found_jobs (id) on delete cascade,
  status text not null check (status in ('snoozed', 'dismissed', 'completed')),
  snooze_until timestamptz,
  dismiss_reason text check (length(dismiss_reason) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, action_key),
  check (status <> 'snoozed' or snooze_until is not null)
);

-- Companies the candidate wants to hear about first. Matched by company_key(), the same spelling
-- rules as contacts, so "Razorpay Software Pvt. Ltd." and "Razorpay" meet.
create table if not exists public.company_watchlist (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  company_name text not null check (length(btrim(company_name)) between 1 and 200),
  company_normalized text generated always as (public.company_key(company_name)) stored,
  notes text check (length(notes) <= 500),
  created_at timestamptz not null default now(),
  unique (user_id, company_normalized),
  check (company_normalized <> '')
);

alter table public.assistant_actions enable row level security;
alter table public.company_watchlist enable row level security;
drop policy if exists assistant_actions_own on public.assistant_actions;
create policy assistant_actions_own on public.assistant_actions for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists company_watchlist_own on public.company_watchlist;
create policy company_watchlist_own on public.company_watchlist for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.assistant_actions, public.company_watchlist to authenticated;

-- An application or posting belongs to the same candidate as the suggestion about it.
create or replace function public.assistant_action_owner() returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  if new.application_id is not null and not exists (select 1 from public.applications where id = new.application_id and user_id = new.user_id) then
    raise exception 'application not found';
  end if;
  if new.found_job_id is not null and not exists (select 1 from public.found_jobs where id = new.found_job_id and user_id = new.user_id) then
    raise exception 'posting not found';
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists assistant_actions_owner on public.assistant_actions;
create trigger assistant_actions_owner before insert or update on public.assistant_actions
  for each row execute function public.assistant_action_owner();

-- Limits, checked under a lock so two requests at once cannot pass together: 50 companies, and
-- 5,000 remembered suggestions (older ones are cleared by the app long before that).
create or replace function public.limit_assistant_rows() returns trigger
language plpgsql security definer set search_path = public as $$
declare cap int := case tg_table_name when 'company_watchlist' then 50 else 5000 end;
declare n int;
begin
  perform pg_advisory_xact_lock(hashtext(tg_table_name || ':' || new.user_id::text));
  execute format('select count(*) from public.%I where user_id = $1', tg_table_name) into n using new.user_id;
  if n >= cap then
    raise exception '% limit reached', case tg_table_name when 'company_watchlist' then 'watchlist' else 'assistant' end;
  end if;
  return new;
end $$;
drop trigger if exists assistant_actions_limit on public.assistant_actions;
create trigger assistant_actions_limit before insert on public.assistant_actions
  for each row execute function public.limit_assistant_rows();
drop trigger if exists company_watchlist_limit on public.company_watchlist;
create trigger company_watchlist_limit before insert on public.company_watchlist
  for each row execute function public.limit_assistant_rows();

-- Same freeze as every other table of the candidate's while their account is being deleted.
drop trigger if exists zz_refuse_while_deleting on public.assistant_actions;
create trigger zz_refuse_while_deleting before insert or update on public.assistant_actions
  for each row execute function public.refuse_while_deleting();
drop trigger if exists zz_refuse_while_deleting on public.company_watchlist;
create trigger zz_refuse_while_deleting before insert or update on public.company_watchlist
  for each row execute function public.refuse_while_deleting();
