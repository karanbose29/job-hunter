-- Track board: an Ghosted stage, a recorded outcome when closing, the current interview round,
-- and follow-ups. Additive only: move_stage stays as it was, so the app version that is live
-- while this migration is applied keeps working until the new app version replaces it.

alter type public.application_stage add value if not exists 'on_hold' after 'offer';

alter table public.applications
  add column close_outcome text check (close_outcome in ('accepted', 'rejected', 'withdrawn')),
  add column interview_round text check (interview_round is null or length(interview_round) between 1 and 40),
  add column followed_up_at timestamptz,
  -- When the card last changed stage. Set by trigger on every stage change, whichever function made it.
  add column stage_changed_at timestamptz not null default now(),
  -- The Follow up clock: an Applied card is due a follow-up 7 days after this.
  add column follow_up_from timestamptz generated always as (greatest(stage_changed_at, followed_up_at)) stored;

-- A closed card needs an outcome or (for cards closed before outcomes existed) a reason.
alter table public.applications drop constraint applications_check;
alter table public.applications add constraint applications_closed_has_outcome
  check (stage <> 'closed' or close_outcome is not null or closed_reason is not null);

create function public.stamp_stage_change() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.stage is distinct from old.stage then new.stage_changed_at := now(); end if;
  return new;
end $$;
create trigger applications_stage_changed before update of stage on public.applications
  for each row execute function public.stamp_stage_change();

-- Backfill. Runs as the migration, so the account-deletion freeze is lifted for this transaction.
select set_config('app.deleting_account', 'on', true);

-- When each card entered its current stage: its latest logged move there, else when it was applied or created.
update public.applications a set stage_changed_at = coalesce(
  (select max(e.created_at) from public.application_events e where e.application_id = a.id and e.to_stage = a.stage),
  a.applied_at, a.created_at);

-- Closed cards: record the outcome only where the old reason says it exactly. Other reasons stay as the note.
update public.applications set
    close_outcome = case closed_reason
      when 'Rejected' then 'rejected'
      when 'Withdrew' then 'withdrawn'
      when 'Accepted another offer' then 'withdrawn' end,
    closed_reason = case when closed_reason in ('Rejected', 'Withdrew') then null else closed_reason end
  where stage = 'closed' and closed_reason in ('Rejected', 'Withdrew', 'Accepted another offer');

select set_config('app.deleting_account', '', true);

create index applications_follow_up on public.applications (user_id, follow_up_from) where stage = 'applied';

/*
 * Move a card, recording an outcome and an optional note when closing, and log it in one
 * transaction. Leaving Closed clears the outcome and note. The interview round is kept, so
 * moving a card back to Interviewing shows it again. Applied evidence follows move_stage.
 */
create function public.move_application(p_application_id uuid, p_stage public.application_stage, p_outcome text, p_note text)
returns public.applications
language plpgsql security invoker set search_path = public as $$
declare app public.applications;
declare old_stage public.application_stage;
declare old_prov text;
declare note text := nullif(left(btrim(coalesce(p_note, '')), 200), '');
begin
  select * into app from public.applications where id = p_application_id and user_id = (select auth.uid()) for update;
  if not found then raise exception 'application not found'; end if;
  if app.stage = p_stage then return app; end if;
  if p_stage = 'closed' and coalesce(p_outcome, '') not in ('accepted', 'rejected', 'withdrawn') then
    raise exception 'closing needs an outcome';
  end if;
  old_stage := app.stage;
  old_prov := app.applied_provenance;
  update public.applications set
      stage = p_stage,
      close_outcome = case when p_stage = 'closed' then p_outcome else null end,
      closed_reason = case when p_stage = 'closed' then note else null end,
      applied_at = case
        when p_stage in ('saved', 'preparing') then null
        when p_stage = 'applied' and applied_at is null then now()
        else applied_at end,
      applied_provenance = case
        when p_stage in ('saved', 'preparing') then null
        when p_stage = 'applied' and applied_at is null then 'manual_move'
        else applied_provenance end,
      awaiting_confirmation = case when p_stage = 'applied' then false else awaiting_confirmation end,
      updated_at = now()
    where id = app.id returning * into app;
  insert into public.application_events (user_id, application_id, kind, from_stage, to_stage, provenance, detail)
    values (app.user_id, app.id, 'stage_changed', old_stage, p_stage, 'manual',
            case when p_stage = 'closed' then jsonb_strip_nulls(jsonb_build_object('outcome', p_outcome, 'reason', note)) else '{}'::jsonb end);
  if p_stage in ('saved', 'preparing') and old_prov is not null then
    insert into public.application_events (user_id, application_id, kind, from_stage, to_stage, provenance, detail)
      values (app.user_id, app.id, 'submission_retracted', old_stage, p_stage, 'manual', jsonb_build_object('previous', old_prov));
  end if;
  return app;
end $$;
grant execute on function public.move_application(uuid, public.application_stage, text, text) to authenticated;

-- Record that the candidate chased an Applied card. Restarts its 7-day Follow up clock.
create function public.mark_followed_up(p_application_id uuid) returns public.applications
language plpgsql security invoker set search_path = public as $$
declare app public.applications;
begin
  select * into app from public.applications where id = p_application_id and user_id = (select auth.uid()) for update;
  if not found then raise exception 'application not found'; end if;
  if app.stage <> 'applied' then raise exception 'only applied cards can be followed up'; end if;
  update public.applications set followed_up_at = now(), updated_at = now() where id = app.id returning * into app;
  insert into public.application_events (user_id, application_id, kind, from_stage, to_stage, provenance, detail)
    values (app.user_id, app.id, 'followed_up', app.stage, app.stage, 'manual', '{}'::jsonb);
  return app;
end $$;
grant execute on function public.mark_followed_up(uuid) to authenticated;

-- Set or clear the current interview round (up to 40 characters) and log it.
create function public.set_interview_round(p_application_id uuid, p_round text) returns public.applications
language plpgsql security invoker set search_path = public as $$
declare app public.applications;
declare r text := nullif(left(btrim(coalesce(p_round, '')), 40), '');
begin
  select * into app from public.applications where id = p_application_id and user_id = (select auth.uid()) for update;
  if not found then raise exception 'application not found'; end if;
  if app.interview_round is not distinct from r then return app; end if;
  update public.applications set interview_round = r, updated_at = now() where id = app.id returning * into app;
  insert into public.application_events (user_id, application_id, kind, from_stage, to_stage, provenance, detail)
    values (app.user_id, app.id, 'round_changed', app.stage, app.stage, 'manual', jsonb_strip_nulls(jsonb_build_object('round', r)));
  return app;
end $$;
grant execute on function public.set_interview_round(uuid, text) to authenticated;
