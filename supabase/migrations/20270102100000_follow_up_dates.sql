-- Follow up by hand. Candidates can put a card in Follow up themselves and pick its follow-up date;
-- every date a card had is kept, so the card can show which ones were met, missed or changed.
--
-- The automatic rule stays: with no date chosen, an Applied card is due 7 days after it was applied
-- or last followed up (India's calendar day). A chosen date replaces that until the card changes
-- stage or is followed up, which starts the 7 days again.
--
-- Additive for the app version that is live while this is applied: it still reads follow_up_from
-- and calls mark_followed_up(uuid) and move_application, which keep their signatures.

-- The date the candidate chose, if any. Cleared when the card changes stage or is followed up.
alter table public.applications add column follow_up_chosen_on date;

-- The day an Applied card shows in Follow up: the chosen date, else 7 days after follow_up_from.
alter table public.applications add column follow_up_due_on date generated always as (
  coalesce(follow_up_chosen_on, (greatest(stage_changed_at, followed_up_at) at time zone 'Asia/Kolkata')::date + 7)
) stored;

create index applications_follow_up_due on public.applications (user_id, follow_up_due_on) where stage = 'applied';
drop index if exists public.applications_follow_up;

-- Every follow-up date an Applied card has had. Written only by the trigger below.
create table public.follow_up_dates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  application_id uuid not null references public.applications (id) on delete cascade,
  due_on date not null,
  -- auto: the 7-day rule; you: the candidate picked it.
  set_by text not null check (set_by in ('auto', 'you')),
  set_at timestamptz not null default now(),
  ended_at timestamptz,
  -- followed_up: the candidate followed up; changed: another date replaced it; left_applied: the card moved on.
  ended_how text check (ended_how in ('followed_up', 'changed', 'left_applied')),
  check ((ended_at is null) = (ended_how is null))
);
create index follow_up_dates_by_application on public.follow_up_dates (application_id, set_at desc, id);
create unique index follow_up_dates_one_open on public.follow_up_dates (application_id) where ended_at is null;

alter table public.follow_up_dates enable row level security;
create policy follow_up_dates_own_read on public.follow_up_dates for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.follow_up_dates from anon, authenticated;
grant select on public.follow_up_dates to authenticated;

-- A stage change or a follow-up drops the chosen date, so the 7-day rule applies again.
create function public.clear_chosen_follow_up() returns trigger
language plpgsql set search_path = public as $$
begin
  if (new.stage is distinct from old.stage or new.followed_up_at is distinct from old.followed_up_at)
     and new.follow_up_chosen_on is not distinct from old.follow_up_chosen_on then
    new.follow_up_chosen_on := null;
  end if;
  return new;
end $$;
create trigger applications_clear_chosen_follow_up before update on public.applications
  for each row execute function public.clear_chosen_follow_up();

-- Keep follow_up_dates in step with the card: close the open date when it changes or the card
-- leaves Applied, and open the new one while the card is in Applied. A date opened earlier in the
-- same transaction (moving a Saved card straight to Follow up passes through the automatic date)
-- is removed rather than kept as a change.
create function public.log_follow_up_date() returns trigger
language plpgsql security definer set search_path = public as $$
declare how text;
begin
  if tg_op = 'UPDATE' then
    how := case
      when new.stage <> 'applied' then 'left_applied'
      when new.followed_up_at is distinct from old.followed_up_at then 'followed_up'
      else 'changed' end;
    delete from public.follow_up_dates
      where application_id = new.id and ended_at is null and set_at = now() and how = 'changed';
    update public.follow_up_dates set ended_at = now(), ended_how = how
      where application_id = new.id and ended_at is null;
  end if;
  if new.stage = 'applied' then
    insert into public.follow_up_dates (user_id, application_id, due_on, set_by)
      values (new.user_id, new.id, new.follow_up_due_on, case when new.follow_up_chosen_on is not null then 'you' else 'auto' end);
  end if;
  return null;
end $$;
revoke all on function public.log_follow_up_date() from public, anon, authenticated;
create trigger applications_log_follow_up_insert after insert on public.applications
  for each row when (new.stage = 'applied') execute function public.log_follow_up_date();
create trigger applications_log_follow_up_update after update on public.applications
  for each row when ((old.stage = 'applied' or new.stage = 'applied')
    and (old.follow_up_due_on is distinct from new.follow_up_due_on or old.stage is distinct from new.stage))
  execute function public.log_follow_up_date();

/*
 * Choose a card's follow-up date. A card not yet in Applied moves there first (as a move to Applied
 * does, with the same history and submission record). Today or earlier puts it in Follow up now;
 * a later date puts it back in Applied until then. Closed cards are reopened first, in the app.
 */
create function public.set_follow_up_date(p_application_id uuid, p_due date) returns public.applications
language plpgsql security invoker set search_path = public as $$
declare app public.applications;
declare today date := (now() at time zone 'Asia/Kolkata')::date;
declare previous date;
begin
  if p_due is null or p_due < today - 366 or p_due > today + 366 then raise exception 'follow-up date out of range'; end if;
  select * into app from public.applications where id = p_application_id and user_id = (select auth.uid()) for update;
  if not found then raise exception 'application not found'; end if;
  if app.stage = 'closed' then raise exception 'closed applications have no follow-up date'; end if;
  if app.stage <> 'applied' then
    app := public.move_application(p_application_id, 'applied', null, null);
  end if;
  previous := app.follow_up_due_on;
  if previous = p_due and app.follow_up_chosen_on is not null then return app; end if;
  update public.applications set follow_up_chosen_on = p_due, updated_at = now() where id = app.id returning * into app;
  insert into public.application_events (user_id, application_id, kind, from_stage, to_stage, provenance, detail)
    values (app.user_id, app.id, 'follow_up_date_set', app.stage, app.stage, 'manual',
            jsonb_build_object('due', p_due, 'previous', previous));
  return app;
end $$;
revoke all on function public.set_follow_up_date(uuid, date) from public, anon;
grant execute on function public.set_follow_up_date(uuid, date) to authenticated;

-- The email digest's follow-ups: Applied cards whose follow-up date has come.
create or replace function public.alert_digest(p_user uuid, p_since timestamptz, p_now timestamptz default now()) returns jsonb
language sql stable security definer set search_path = public as $$
  with f as (
    select coalesce(a.include_tasks, true) as tasks, coalesce(a.include_follow_ups, true) as follow_ups,
           coalesce(a.include_jobs, true) as jobs, (p_now at time zone 'Asia/Kolkata')::date as today
    from (select 1) one left join public.alert_settings a on a.user_id = p_user
  ),
  due as (
    select t.id, t.title, t.due_on, j.id as job_id, j.title as job_title, j.company
    from public.tasks t
    left join public.applications ap on ap.id = t.application_id
    left join public.jobs j on j.id = ap.job_id
    where t.user_id = p_user and t.done_at is null and t.due_on <= (select today from f) and (select tasks from f)
    order by t.due_on, t.created_at, t.id
  ),
  fu as (
    select ap.id, j.id as job_id, j.title, j.company, ap.follow_up_from, ap.follow_up_due_on
    from public.applications ap join public.jobs j on j.id = ap.job_id
    where ap.user_id = p_user and ap.stage = 'applied' and ap.follow_up_due_on <= (select today from f) and (select follow_ups from f)
    order by ap.follow_up_due_on, ap.follow_up_from, ap.id
  ),
  cf as (
    select ap.id, j.id as job_id, j.title, j.company
    from public.applications ap join public.jobs j on j.id = ap.job_id
    where ap.user_id = p_user and ap.awaiting_confirmation and (ap.confirm_snoozed_until is null or ap.confirm_snoozed_until <= p_now)
      and (select follow_ups from f)
    order by ap.external_opened_at nulls last, ap.id
  ),
  nj as (
    select fj.id, fj.title, fj.company, fj.location, fj.match_level
    from public.found_jobs fj
    where fj.user_id = p_user and fj.first_seen_at > p_since and fj.match_level in ('meets', 'partly')
      and fj.dismissed_at is null and fj.gone_at is null and fj.saved_job_id is null and (select jobs from f)
    order by (fj.match_level = 'meets') desc, fj.first_seen_at desc, fj.id
  )
  select jsonb_build_object(
    'today', (select today from f),
    'tasks', jsonb_build_object('count', (select count(*) from due), 'overdue', (select count(*) from due where due_on < (select today from f)),
      'items', coalesce((select jsonb_agg(to_jsonb(d)) from (select * from due limit 20) d), '[]'::jsonb)),
    'follow_ups', jsonb_build_object('count', (select count(*) from fu),
      'items', coalesce((select jsonb_agg(to_jsonb(x)) from (select * from fu limit 20) x), '[]'::jsonb)),
    'confirm', jsonb_build_object('count', (select count(*) from cf),
      'items', coalesce((select jsonb_agg(to_jsonb(x)) from (select * from cf limit 20) x), '[]'::jsonb)),
    'jobs', jsonb_build_object('count', (select count(*) from nj),
      'items', coalesce((select jsonb_agg(to_jsonb(x)) from (select * from nj limit 10) x), '[]'::jsonb))
  );
$$;
revoke all on function public.alert_digest(uuid, timestamptz, timestamptz) from public, anon, authenticated;

-- The assistant's snapshot also carries each card's follow-up date. Otherwise as in 20261231200000.
create or replace function public.assistant_snapshot(p_user uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with prof as (
    select id from public.profile_versions where user_id = p_user and status = 'approved' order by version desc limit 1
  ), apps as (
    select a.id, a.stage, a.stage_changed_at, a.follow_up_from, a.follow_up_due_on, a.next_action, a.next_action_due, a.interview_at,
      a.awaiting_confirmation, a.updated_at, j.id as job_id, j.title, j.company
    from public.applications a join public.jobs j on j.id = a.job_id
    where a.user_id = p_user and a.stage in ('saved', 'preparing', 'applied', 'interviewing')
    order by a.updated_at desc limit 200
  ), watch as (
    select company_name, company_normalized from public.company_watchlist where user_id = p_user limit 50
  )
  select jsonb_build_object(
    'today', ((now() at time zone 'Asia/Kolkata')::date)::text,
    'apps', coalesce((select jsonb_agg(jsonb_build_object(
      'id', x.id, 'stage', x.stage, 'stage_changed_at', x.stage_changed_at, 'follow_up_from', x.follow_up_from, 'follow_up_due_on', x.follow_up_due_on,
      'next_action', x.next_action, 'next_action_due', x.next_action_due, 'interview_at', x.interview_at,
      'awaiting_confirmation', x.awaiting_confirmation,
      'job', jsonb_build_object('id', x.job_id, 'title', x.title, 'company', x.company),
      'follow_ups', (select count(*) from public.application_events e where e.user_id = p_user and e.application_id = x.id and e.kind = 'followed_up' and e.created_at >= x.stage_changed_at),
      'contacts', (select count(*) from public.application_contacts c where c.user_id = p_user and c.application_id = x.id),
      'drafts', (select count(*) from public.document_versions d where d.user_id = p_user and d.job_id = x.job_id and d.status = 'draft'),
      'approved', (select count(*) from public.document_versions d where d.user_id = p_user and d.job_id = x.job_id and d.status = 'approved')
    ) order by x.updated_at desc) from apps x), '[]'::jsonb),
    'stage_counts', coalesce((select jsonb_object_agg(stage, n) from (
      select stage, count(*) as n from public.applications where user_id = p_user group by stage) s), '{}'::jsonb),
    'tasks', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'due_on', t.due_on,
        'job', case when j.id is null then null else jsonb_build_object('id', j.id, 'title', j.title, 'company', j.company) end) order by t.due_on, t.id)
      from public.tasks t left join public.applications a on a.id = t.application_id left join public.jobs j on j.id = a.job_id
      where t.user_id = p_user and t.done_at is null and t.due_on <= (now() at time zone 'Asia/Kolkata')::date), '[]'::jsonb),
    'watchlist', coalesce((select jsonb_agg(company_name order by company_name) from watch), '[]'::jsonb),
    'watch_roles', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'title', f.title, 'company', f.company, 'match', f.match, 'first_seen_at', f.first_seen_at) order by f.first_seen_at desc)
      from (select * from public.found_jobs f
        where f.user_id = p_user and f.dismissed_at is null and f.gone_at is null and f.saved_job_id is null
          and f.match_profile_version = (select id from prof) and f.match_level in ('meets', 'partly')
          and f.first_seen_at >= now() - interval '7 days'
          and public.company_key(f.company) in (select company_normalized from watch)
        order by f.first_seen_at desc limit 30) f), '[]'::jsonb),
    'remembered', coalesce((select jsonb_agg(jsonb_build_object('action_key', r.action_key, 'status', r.status, 'snooze_until', r.snooze_until))
      from public.assistant_actions r where r.user_id = p_user and (r.status <> 'snoozed' or r.snooze_until > now())), '[]'::jsonb)
  );
$function$;
revoke all on function public.assistant_snapshot(uuid) from public, anon, authenticated;

-- Start each Applied card's list with the date it has now. Runs as the migration, so the
-- account-deletion freeze does not apply to this insert.
insert into public.follow_up_dates (user_id, application_id, due_on, set_by, set_at)
  select user_id, id, follow_up_due_on, 'auto', follow_up_from
  from public.applications where stage = 'applied';

-- No new rows for an account being deleted.
create trigger zz_refuse_while_deleting before insert or update on public.follow_up_dates
  for each row execute function public.refuse_while_deleting();
