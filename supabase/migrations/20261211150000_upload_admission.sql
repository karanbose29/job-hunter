-- R2 / JH-11: upload limits that hold under concurrency and are counted before any parsing.
--
-- Every upload attempt is admitted first by admit_cv_upload(), under a per-user lock, against a
-- server-owned ledger (cv_upload_attempts) that users can read but not write. Admission reserves the
-- exact storage path; Storage accepts a CV file only into an open reservation, so uploads made
-- directly with a user's token cannot skip the limits. complete_cv_upload() records the CV and closes
-- the reservation in one transaction. Rejected and failed attempts still count towards the hourly
-- limit, so repeating a bad file cannot cause unbounded parsing work.

create table public.cv_upload_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  path text not null unique,
  bytes bigint not null check (bytes > 0),
  status text not null default 'reserved' check (status in ('reserved', 'stored', 'rejected', 'failed')),
  reason text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '10 minutes',
  finished_at timestamptz
);
create index on public.cv_upload_attempts (user_id, created_at desc);
alter table public.cv_upload_attempts enable row level security;
create policy owner_select on public.cv_upload_attempts for select to authenticated
  using (user_id = (select auth.uid()));
grant select on public.cv_upload_attempts to authenticated;
revoke all on public.cv_upload_attempts from anon;

-- Limits (also shown to users by the app).
create function public.cv_limits() returns jsonb language sql immutable as $$
  select jsonb_build_object('max_files', 30, 'max_total_bytes', 50 * 1024 * 1024, 'max_file_bytes', 5 * 1024 * 1024,
                            'max_attempts_per_hour', 10, 'max_attempts_per_day', 40)
$$;

create function public.admit_cv_upload(p_bytes bigint, p_ext text)
returns public.cv_upload_attempts
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  lim jsonb := public.cv_limits();
  stored_files integer;
  stored_bytes bigint;
  open_count integer;
  open_bytes bigint;
  r public.cv_upload_attempts;
begin
  if uid is null then raise exception 'not signed in'; end if;
  if p_ext not in ('pdf', 'docx', 'doc', 'odt', 'rtf', 'txt') then raise exception 'unsupported type'; end if;
  if p_bytes <= 0 or p_bytes > (lim->>'max_file_bytes')::bigint then raise exception 'file too large'; end if;

  -- One admission at a time per user, so concurrent uploads cannot all pass the same check.
  perform pg_advisory_xact_lock(hashtextextended('cv_upload:' || uid::text, 0));

  if (select count(*) from public.cv_upload_attempts where user_id = uid and created_at > now() - interval '1 hour')
       >= (lim->>'max_attempts_per_hour')::int
     or (select count(*) from public.cv_upload_attempts where user_id = uid and created_at > now() - interval '1 day')
       >= (lim->>'max_attempts_per_day')::int then
    raise exception 'too many uploads, try again later';
  end if;

  select count(*), coalesce(sum(coalesce((metadata->>'size')::bigint, 0)), 0) into stored_files, stored_bytes
    from storage.objects where bucket_id = 'cvs' and (storage.foldername(name))[1] = uid::text;
  select count(*), coalesce(sum(bytes), 0) into open_count, open_bytes
    from public.cv_upload_attempts where user_id = uid and status = 'reserved' and expires_at > now();
  if stored_files + open_count >= (lim->>'max_files')::int then raise exception 'file limit reached'; end if;
  if stored_bytes + open_bytes + p_bytes > (lim->>'max_total_bytes')::bigint then raise exception 'storage limit reached'; end if;

  insert into public.cv_upload_attempts (user_id, path, bytes)
  values (uid, uid::text || '/' || gen_random_uuid()::text || '.' || p_ext, p_bytes)
  returning * into r;
  return r;
end $$;

-- Close an attempt without storing anything (file refused, unreadable or timed out).
create function public.end_cv_upload(p_attempt uuid, p_status text, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_status not in ('rejected', 'failed') then raise exception 'bad status'; end if;
  update public.cv_upload_attempts set status = p_status, reason = left(p_reason, 300), finished_at = now()
    where id = p_attempt and user_id = auth.uid() and status = 'reserved';
end $$;

-- Record the stored file and close the reservation, in one transaction.
create function public.complete_cv_upload(p_attempt uuid, p_filename text, p_mime text, p_parse_status text, p_text text)
returns public.cv_documents
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  a public.cv_upload_attempts;
  d public.cv_documents;
begin
  select * into a from public.cv_upload_attempts where id = p_attempt and user_id = uid for update;
  if not found or a.status <> 'reserved' then raise exception 'upload not reserved'; end if;
  if not exists (select 1 from storage.objects where bucket_id = 'cvs' and name = a.path) then
    raise exception 'file not stored';
  end if;
  insert into public.cv_documents (user_id, storage_path, filename, mime_type, size_bytes, parse_status, extracted_text)
  values (uid, a.path, left(coalesce(nullif(p_filename, ''), 'cv'), 200), p_mime, a.bytes, p_parse_status, p_text)
  returning * into d;
  update public.cv_upload_attempts set status = 'stored', finished_at = now() where id = a.id;
  return d;
end $$;

revoke all on function public.cv_limits() from public, anon;
revoke all on function public.admit_cv_upload(bigint, text) from public, anon;
revoke all on function public.end_cv_upload(uuid, text, text) from public, anon;
revoke all on function public.complete_cv_upload(uuid, text, text, text, text) from public, anon;
grant execute on function public.cv_limits() to authenticated;
grant execute on function public.admit_cv_upload(bigint, text) to authenticated;
grant execute on function public.end_cv_upload(uuid, text, text) to authenticated;
grant execute on function public.complete_cv_upload(uuid, text, text, text, text) to authenticated;

-- Storage: a CV file can only be written into an open reservation for that exact path and size cap.
drop policy cvs_owner_insert on storage.objects;
create policy cvs_owner_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'cvs'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and exists (
      select 1 from public.cv_upload_attempts a
      where a.user_id = (select auth.uid()) and a.path = name and a.status = 'reserved' and a.expires_at > now()
    )
  );

-- CV records are written only by complete_cv_upload(); the old per-row hourly trigger is replaced by
-- the ledger above.
drop trigger cv_documents_rate on public.cv_documents;
drop function public.limit_cv_uploads();
drop policy owner_insert on public.cv_documents;
revoke insert on public.cv_documents from authenticated;
