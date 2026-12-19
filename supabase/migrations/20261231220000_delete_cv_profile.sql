-- "Delete my CV and profile" on /profile: a fresh start without deleting the account.
-- Removes this person's CV records (the files are removed from storage by the app, before and
-- after this runs) and every profile version, draft and approved. Fit checks, handoff requests
-- and prepared documents made from a profile go with it (their foreign keys cascade); jobs and
-- found jobs keep their rows, with the profile reference set to null. Jobs, applications, notes,
-- contacts, credits, the upload ledger and the free period (accounts.trial_started_at) stay.
create or replace function public.delete_my_cv_and_profile() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  n_cv int;
  n_profile int;
begin
  if me is null then raise exception 'not signed in'; end if;
  delete from public.profile_versions where user_id = me;
  get diagnostics n_profile = row_count;
  delete from public.cv_documents where user_id = me;
  get diagnostics n_cv = row_count;
  return jsonb_build_object('cvs', n_cv, 'profiles', n_profile);
end $$;
revoke all on function public.delete_my_cv_and_profile() from public, anon;
grant execute on function public.delete_my_cv_and_profile() to authenticated;
