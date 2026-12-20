-- A fourth way an application can end: "ghosted", for an employer that never replied and that
-- the candidate has given up on. The Ghosted column (stage on_hold) stays as it is: it holds open
-- cards that have gone quiet but may still hear back. Closing a card as ghosted takes it off the board.
-- Additive only: the app version that is live while this is applied never sends 'ghosted'.

alter table public.applications drop constraint applications_close_outcome_check;
alter table public.applications add constraint applications_close_outcome_check
  check (close_outcome in ('accepted', 'rejected', 'withdrawn', 'ghosted'));

/*
 * As in 20261212100000_track_board.sql, with 'ghosted' accepted as an outcome.
 */
create or replace function public.move_application(p_application_id uuid, p_stage public.application_stage, p_outcome text, p_note text)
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
  if p_stage = 'closed' and coalesce(p_outcome, '') not in ('accepted', 'rejected', 'withdrawn', 'ghosted') then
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
