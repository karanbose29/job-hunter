-- Audit fixes JH-12, JH-13 and JH-14 (11 Dec 2026).
-- Multi-step writes become single database functions (one transaction each, run as the
-- signed-in user so row-level security still applies), and the database itself protects
-- approved records and the application history.

------------------------------------------------------------------------------------------
-- JH-12: atomic, retry-safe writes
------------------------------------------------------------------------------------------

-- Add job: job, card and first event together. A retried form submission carries the same
-- request id and returns the job created the first time instead of adding a second one.
-- (Two genuinely different postings with the same title and company stay separate.)
alter table public.jobs add column client_request_id uuid;
create unique index jobs_user_request on public.jobs (user_id, client_request_id) where client_request_id is not null;

create function public.add_job(
  p_title text, p_company text, p_location text, p_source_url text,
  p_compensation text, p_description text, p_request_id uuid
) returns jsonb
language plpgsql security invoker set search_path = public as $$
declare uid uuid := auth.uid();
declare j public.jobs;
declare a public.applications;
begin
  if uid is null then raise exception 'not signed in'; end if;
  if p_request_id is not null then
    select * into j from public.jobs where user_id = uid and client_request_id = p_request_id;
  end if;
  if j.id is null then
    begin
      insert into public.jobs (user_id, title, company, location, source_url, compensation, description, client_request_id)
        values (uid, p_title, p_company, p_location, p_source_url, p_compensation, coalesce(p_description, ''), p_request_id)
        returning * into j;
    exception when unique_violation then
      select * into j from public.jobs where user_id = uid and client_request_id = p_request_id;
      select * into a from public.applications where job_id = j.id;
      return jsonb_build_object('job', to_jsonb(j), 'application', to_jsonb(a), 'created', false);
    end;
    insert into public.applications (user_id, job_id, stage, employer_url)
      values (uid, j.id, 'saved', p_source_url) returning * into a;
    insert into public.application_events (user_id, application_id, kind, to_stage, provenance)
      values (uid, a.id, 'created', 'saved', 'candidate_reported');
    return jsonb_build_object('job', to_jsonb(j), 'application', to_jsonb(a), 'created', true);
  end if;
  select * into a from public.applications where job_id = j.id;
  return jsonb_build_object('job', to_jsonb(j), 'application', to_jsonb(a), 'created', false);
end $$;

-- Replace the profile draft: delete, number and insert under one per-user lock.
create function public.replace_profile_draft(p_data jsonb, p_preferences jsonb, p_warnings jsonb, p_source_cv_id uuid)
returns public.profile_versions
language plpgsql security invoker set search_path = public as $$
declare uid uuid := auth.uid();
declare v integer;
declare row public.profile_versions;
begin
  if uid is null then raise exception 'not signed in'; end if;
  perform pg_advisory_xact_lock(hashtextextended('profile:' || uid::text, 0));
  delete from public.profile_versions where user_id = uid and status = 'draft';
  select coalesce(max(version), 0) + 1 into v from public.profile_versions where user_id = uid;
  insert into public.profile_versions (user_id, version, status, data, preferences, warnings, source_cv_id)
    values (uid, v, 'draft', p_data, coalesce(p_preferences, '{}'::jsonb), coalesce(p_warnings, '[]'::jsonb), p_source_cv_id)
    returning * into row;
  return row;
end $$;

-- Approve the draft and start the free period in one step.
create function public.approve_profile_draft(p_id uuid) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
declare started timestamptz;
begin
  if uid is null then raise exception 'not signed in'; end if;
  update public.profile_versions set status = 'approved', approved_at = now()
    where id = p_id and user_id = uid and status = 'draft';
  if not found then raise exception 'draft not found'; end if;
  update public.accounts set trial_started_at = now() where user_id = uid and trial_started_at is null;
  select trial_started_at into started from public.accounts where user_id = uid;
  return started;
end $$;
revoke all on function public.approve_profile_draft(uuid) from public, anon;
grant execute on function public.approve_profile_draft(uuid) to authenticated;

-- Move a card and log it together. Moving a submitted card back to Saved or Preparing is a
-- correction: the submission evidence is cleared (and logged), so the next real confirmation counts.
create function public.move_stage(p_application_id uuid, p_stage public.application_stage, p_reason text)
returns public.applications
language plpgsql security invoker set search_path = public as $$
declare app public.applications;
declare old_stage public.application_stage;
declare old_prov text;
begin
  select * into app from public.applications where id = p_application_id and user_id = (select auth.uid()) for update;
  if not found then raise exception 'application not found'; end if;
  if app.stage = p_stage then return app; end if;
  if p_stage = 'closed' and coalesce(btrim(p_reason), '') = '' then raise exception 'closing needs a reason'; end if;
  old_stage := app.stage;
  old_prov := app.applied_provenance;
  update public.applications set
      stage = p_stage,
      closed_reason = case when p_stage = 'closed' then left(btrim(p_reason), 200) else null end,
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
            case when p_stage = 'closed' then jsonb_build_object('reason', app.closed_reason) else '{}'::jsonb end);
  if p_stage in ('saved', 'preparing') and old_prov is not null then
    insert into public.application_events (user_id, application_id, kind, from_stage, to_stage, provenance, detail)
      values (app.user_id, app.id, 'submission_retracted', old_stage, p_stage, 'manual', jsonb_build_object('previous', old_prov));
  end if;
  return app;
end $$;

-- Record a visit to the employer's site. The row lock makes "first visit" log exactly once.
create function public.record_external_open(p_application_id uuid, p_url text) returns public.applications
language plpgsql security invoker set search_path = public as $$
declare app public.applications;
declare old_stage public.application_stage;
declare first_visit boolean;
begin
  select * into app from public.applications where id = p_application_id and user_id = (select auth.uid()) for update;
  if not found then raise exception 'application not found'; end if;
  old_stage := app.stage;
  first_visit := app.external_opened_at is null or app.stage = 'saved';
  update public.applications set
      employer_url = p_url,
      stage = case when stage = 'saved' then 'preparing'::public.application_stage else stage end,
      awaiting_confirmation = (applied_at is null),
      external_opened_at = now(),
      updated_at = now()
    where id = app.id returning * into app;
  if first_visit then
    insert into public.application_events (user_id, application_id, kind, from_stage, to_stage, provenance, detail)
      values (app.user_id, app.id, 'employer_site_opened', old_stage, app.stage, 'candidate_reported', jsonb_build_object('url', p_url));
  end if;
  return app;
end $$;

-- Save the next action and log it together.
create function public.set_next_action(p_application_id uuid, p_text text, p_due date) returns void
language plpgsql security invoker set search_path = public as $$
declare app public.applications;
begin
  update public.applications set next_action = p_text, next_action_due = p_due, updated_at = now()
    where id = p_application_id and user_id = (select auth.uid()) returning * into app;
  if not found then raise exception 'application not found'; end if;
  insert into public.application_events (user_id, application_id, kind, provenance, detail)
    values (app.user_id, app.id, 'next_action_set', 'manual', jsonb_build_object('next_action', p_text, 'due', p_due));
end $$;

------------------------------------------------------------------------------------------
-- JH-13: a manual "Applied" can later be confirmed by the candidate
------------------------------------------------------------------------------------------
create or replace function public.confirm_submission(p_application_id uuid)
returns public.applications
language plpgsql security invoker set search_path = public as $$
declare app public.applications;
declare old_stage public.application_stage;
begin
  select * into app from public.applications
    where id = p_application_id and user_id = (select auth.uid())
    for update;
  if not found then raise exception 'application not found'; end if;
  old_stage := app.stage;
  if app.applied_provenance = 'candidate_confirmed' then
    update public.applications set awaiting_confirmation = false, updated_at = now()
      where id = app.id returning * into app;
    return app;
  end if;
  update public.applications
    set stage = case when stage in ('saved', 'preparing') then 'applied'::public.application_stage else stage end,
        applied_at = coalesce(applied_at, now()),
        applied_provenance = 'candidate_confirmed',
        awaiting_confirmation = false,
        updated_at = now()
    where id = app.id returning * into app;
  insert into public.application_events (user_id, application_id, kind, from_stage, to_stage, provenance)
    values (app.user_id, app.id, 'submission_confirmed', old_stage, app.stage, 'candidate_confirmed');
  return app;
end $$;

------------------------------------------------------------------------------------------
-- JH-14: database invariants beyond owner-only access
------------------------------------------------------------------------------------------

-- A profile version may only point at its own user's CV.
create function public.guard_profile_source_owner() returns trigger
language plpgsql security definer set search_path = public as $$
declare owner uuid;
begin
  if new.source_cv_id is not null then
    select user_id into owner from public.cv_documents where id = new.source_cv_id;
    if owner is distinct from new.user_id then raise exception 'cv not owned by user'; end if;
  end if;
  return new;
end $$;
create trigger profile_versions_source_owner before insert or update on public.profile_versions
  for each row execute function public.guard_profile_source_owner();

-- Approved documents are frozen. Only "did you use it" can change.
create function public.guard_document_version() returns trigger
language plpgsql as $$
begin
  if old.status = 'approved' and (
       new.status is distinct from old.status or new.content is distinct from old.content
    or new.claim_checks is distinct from old.claim_checks or new.origin is distinct from old.origin
    or new.reported_provider is distinct from old.reported_provider or new.approved_at is distinct from old.approved_at
    or new.kind is distinct from old.kind or new.job_id is distinct from old.job_id
    or new.profile_version_id is distinct from old.profile_version_id or new.user_id is distinct from old.user_id
  ) then
    raise exception 'approved documents cannot be changed';
  end if;
  return new;
end $$;
create trigger document_versions_frozen before update on public.document_versions
  for each row execute function public.guard_document_version();

-- Approved profiles cannot be deleted by the user (their documents and checks depend on them).
-- Deleting the whole account still removes everything, because that cascades from auth.users.
drop policy owner_delete on public.profile_versions;
create policy owner_delete_draft on public.profile_versions for delete to authenticated
  using (user_id = (select auth.uid()) and status = 'draft');

-- The application history is append-only for users.
drop policy owner_update on public.application_events;
drop policy owner_delete on public.application_events;
