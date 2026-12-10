-- Audit fixes JH-09 and JH-11 (11 Dec 2026).

-- JH-11: limits enforced where the writes happen, not only in the app.
-- At most 30 CV files per user in storage (users can reach Storage directly with their token).
create function public.cv_file_count(uid uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::integer from storage.objects
  where bucket_id = 'cvs' and (storage.foldername(name))[1] = uid::text;
$$;
revoke all on function public.cv_file_count(uuid) from public, anon;
grant execute on function public.cv_file_count(uuid) to authenticated;

drop policy cvs_owner_insert on storage.objects;
create policy cvs_owner_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'cvs'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and public.cv_file_count((select auth.uid())) < 30
  );

-- At most 10 CV uploads recorded per user per hour.
create function public.limit_cv_uploads() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.cv_documents
      where user_id = new.user_id and created_at > now() - interval '1 hour') >= 10 then
    raise exception 'too many uploads, try again later';
  end if;
  return new;
end $$;
create trigger cv_documents_rate before insert on public.cv_documents
  for each row execute function public.limit_cv_uploads();

-- JH-09: the account can only be deleted once its CV files are gone, whoever calls this.
-- The app removes files first and retries; this makes the order a database rule.
create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = public, auth as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not signed in'; end if;
  if public.cv_file_count(uid) > 0 then
    raise exception 'remove CV files before deleting the account';
  end if;
  delete from auth.users where id = uid;
end $$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
