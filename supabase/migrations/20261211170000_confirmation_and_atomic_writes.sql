-- R5: a confirmation control that is always reachable, a "Still working" that snoozes rather than
-- removes it, and the remaining multi-write operations made atomic and retry-safe.

-- "Still working" hides the banner until this time; the confirmation control itself stays.
alter table public.applications add column confirm_snoozed_until timestamptz;

-- Answer "did you submit?" in one transaction. Retrying the same answer changes nothing more.
create function public.answer_confirmation(p_application_id uuid, p_answer text)
returns public.applications
language plpgsql security invoker set search_path = public as $$
declare app public.applications;
begin
  if p_answer not in ('submitted', 'still_working', 'did_not_apply') then raise exception 'unknown answer'; end if;
  if p_answer = 'submitted' then
    return public.confirm_submission(p_application_id);
  end if;
  select * into app from public.applications
    where id = p_application_id and user_id = (select auth.uid()) for update;
  if not found then raise exception 'application not found'; end if;
  if p_answer = 'still_working' then
    -- Already snoozed (a double click or a retry): nothing new to record.
    if app.confirm_snoozed_until is not null and app.confirm_snoozed_until > now() then return app; end if;
    update public.applications set confirm_snoozed_until = now() + interval '3 days', updated_at = now()
      where id = app.id returning * into app;
  else
    -- "Didn't apply" only withdraws the question; it never changes the stage the candidate chose.
    if not app.awaiting_confirmation then return app; end if;
    update public.applications set awaiting_confirmation = false, confirm_snoozed_until = null, updated_at = now()
      where id = app.id returning * into app;
  end if;
  insert into public.application_events (user_id, application_id, kind, provenance)
    values (app.user_id, app.id, p_answer, 'candidate_reported');
  return app;
end $$;
revoke all on function public.answer_confirmation(uuid, text) from public, anon;
grant execute on function public.answer_confirmation(uuid, text) to authenticated;

-- Opening the employer's site again asks again, so clear any snooze then.
create or replace function public.clear_confirm_snooze() returns trigger
language plpgsql as $$
begin
  if new.external_opened_at is distinct from old.external_opened_at then new.confirm_snoozed_until := null; end if;
  if new.applied_provenance = 'candidate_confirmed' then new.confirm_snoozed_until := null; end if;
  return new;
end $$;
create trigger applications_clear_snooze before update on public.applications
  for each row execute function public.clear_confirm_snooze();

-- Mark a document as used (or not) and log it, together. Setting the same value again logs nothing.
create function public.set_document_used(p_document_id uuid, p_used boolean)
returns public.document_versions
language plpgsql security invoker set search_path = public as $$
declare d public.document_versions; app_id uuid; want text := case when p_used then 'submitted' else 'prepared' end;
begin
  select * into d from public.document_versions
    where id = p_document_id and user_id = (select auth.uid()) for update;
  if not found then raise exception 'document not found'; end if;
  if d.status <> 'approved' then raise exception 'approve this document first'; end if;
  if d.usage_label = want then return d; end if;
  update public.document_versions set usage_label = want where id = d.id returning * into d;
  select id into app_id from public.applications where job_id = d.job_id and user_id = d.user_id;
  if app_id is not null then
    insert into public.application_events (user_id, application_id, kind, provenance, detail)
      values (d.user_id, app_id, case when p_used then 'document_marked_used' else 'document_unmarked' end,
              'candidate_reported', jsonb_build_object('document_id', d.id));
  end if;
  return d;
end $$;
revoke all on function public.set_document_used(uuid, boolean) from public, anon;
grant execute on function public.set_document_used(uuid, boolean) to authenticated;

-- Edit a job: the job, the fit check it invalidates, the card's link and the history entry in one
-- transaction. Saving the same values again changes and logs nothing. Returns the changed field names.
create function public.update_job(
  p_job_id uuid, p_title text, p_company text, p_location text, p_source_url text,
  p_compensation text, p_description text
) returns text[]
language plpgsql security invoker set search_path = public as $$
declare j public.jobs; changed text[] := '{}'; app_id uuid;
begin
  select * into j from public.jobs where id = p_job_id and user_id = (select auth.uid()) for update;
  if not found then raise exception 'job not found'; end if;
  if j.title is distinct from p_title then changed := array_append(changed, 'title'); end if;
  if j.company is distinct from p_company then changed := array_append(changed, 'company'); end if;
  if j.location is distinct from p_location then changed := array_append(changed, 'location'); end if;
  if j.source_url is distinct from p_source_url then changed := array_append(changed, 'source_url'); end if;
  if j.compensation is distinct from p_compensation then changed := array_append(changed, 'compensation'); end if;
  if j.description is distinct from p_description then changed := array_append(changed, 'description'); end if;
  if cardinality(changed) = 0 then return changed; end if;

  update public.jobs set title = p_title, company = p_company, location = p_location, source_url = p_source_url,
    compensation = p_compensation, description = p_description
    where id = j.id;
  -- A fit check compares the old title, location and description; it would now be misleading.
  if changed && array['title', 'location', 'description'] then
    delete from public.assessments where job_id = j.id and user_id = j.user_id;
  end if;
  select id into app_id from public.applications where job_id = j.id and user_id = j.user_id for update;
  if app_id is not null then
    if 'source_url' = any (changed) then
      update public.applications set employer_url = p_source_url, updated_at = now() where id = app_id;
    end if;
    insert into public.application_events (user_id, application_id, kind, provenance, detail)
      values (j.user_id, app_id, 'job_edited', 'candidate_reported', jsonb_build_object('fields', to_jsonb(changed)));
  end if;
  return changed;
end $$;
revoke all on function public.update_job(uuid, text, text, text, text, text, text) from public, anon;
grant execute on function public.update_job(uuid, text, text, text, text, text, text) to authenticated;
