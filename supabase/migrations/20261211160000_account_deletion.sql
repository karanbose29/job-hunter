-- R4: account deletion is a recorded, resumable process.
--
-- Deleting CV files (Storage API) and deleting the login (database) cannot be one transaction.
-- So a deletion request is saved first; from then on the account is frozen (no new rows, no
-- edits, no new files), the app removes files and retries until none remain, and only then
-- deletes the login, which removes every row including this request. If any step fails the
-- account stays frozen and shows "deletion in progress", and asking again resumes it.

create table public.account_deletions (
  user_id uuid primary key references auth.users (id) on delete cascade,
  requested_at timestamptz not null default now(),
  attempts int not null default 1,
  last_attempt_at timestamptz not null default now(),
  last_error text
);
alter table public.account_deletions enable row level security;
create policy owner_select on public.account_deletions for select to authenticated
  using (user_id = (select auth.uid()));
grant select on public.account_deletions to authenticated;
revoke all on public.account_deletions from anon;

create function public.deletion_pending(uid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.account_deletions where user_id = uid);
$$;
revoke all on function public.deletion_pending(uuid) from public, anon;
grant execute on function public.deletion_pending(uuid) to authenticated;

-- Start, or resume, deletion. Repeating it never resets the request; it counts the attempt.
create function public.begin_account_deletion() returns public.account_deletions
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); r public.account_deletions;
begin
  if uid is null then raise exception 'not signed in'; end if;
  insert into public.account_deletions (user_id) values (uid)
  on conflict (user_id) do update
    set attempts = account_deletions.attempts + 1, last_attempt_at = now()
  returning * into r;
  -- Reservations still open cannot be completed now; close them so the ledger is honest.
  update public.cv_upload_attempts set status = 'failed', reason = 'account deletion', finished_at = now()
    where user_id = uid and status = 'reserved';
  return r;
end $$;
revoke all on function public.begin_account_deletion() from public, anon;
grant execute on function public.begin_account_deletion() to authenticated;

-- Record why the last attempt stopped, for the "deletion in progress" notice.
create function public.note_deletion_error(p_error text) returns void
language sql security definer set search_path = public as $$
  update public.account_deletions set last_error = left(p_error, 500)
  where user_id = auth.uid();
$$;
revoke all on function public.note_deletion_error(text) from public, anon;
grant execute on function public.note_deletion_error(text) to authenticated;

-- Freeze: while a deletion is pending, the account's rows cannot be added to or changed.
-- Deletes stay allowed. The final delete_my_account() sets a transaction-local flag so the
-- cascade (which sets some references to null) can run.
create function public.refuse_while_deleting() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('app.deleting_account', true), '') = 'on' then return new; end if;
  if exists (select 1 from public.account_deletions where user_id = new.user_id) then
    raise exception 'account is being deleted' using errcode = 'P0001';
  end if;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['accounts', 'profile_versions', 'cv_documents', 'jobs', 'applications',
    'application_events', 'notes', 'assessments', 'handoff_requests', 'document_versions'] loop
    execute format('create trigger zz_refuse_while_deleting before insert or update on public.%I
      for each row execute function public.refuse_while_deleting()', t);
  end loop;
end $$;
-- Upload ledger: no new reservations; closing existing ones (updates) stays allowed.
create trigger zz_refuse_while_deleting before insert on public.cv_upload_attempts
  for each row execute function public.refuse_while_deleting();

-- No new CV files while deleting, even into a reservation made just before.
drop policy cvs_owner_insert on storage.objects;
create policy cvs_owner_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'cvs'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and not public.deletion_pending((select auth.uid()))
    and exists (
      select 1 from public.cv_upload_attempts a
      where a.user_id = (select auth.uid()) and a.path = name and a.status = 'reserved' and a.expires_at > now()
    )
  );

-- The last step: only after deletion was started and every file is gone.
create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = public, auth as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not signed in'; end if;
  if public.cv_file_count(uid) > 0 then
    raise exception 'remove CV files before deleting the account';
  end if;
  if not public.deletion_pending(uid) then
    raise exception 'start deletion first';
  end if;
  perform set_config('app.deleting_account', 'on', true);
  delete from auth.users where id = uid;
end $$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
