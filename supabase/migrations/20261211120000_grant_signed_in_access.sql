-- Hosted Supabase projects created in 2026 no longer give the API roles
-- table privileges by default (the local CLI still does), so on the live
-- project every signed-in read failed with "permission denied".
-- Grant signed-in users table access; row-level security (owner-only on
-- every table) still decides which rows they can touch. Signed-out
-- visitors (anon) get nothing.
grant usage on schema public to authenticated;

grant select, insert, update, delete on
  public.accounts,
  public.application_events,
  public.applications,
  public.assessments,
  public.cv_documents,
  public.document_versions,
  public.jobs,
  public.notes,
  public.profile_versions
to authenticated;

revoke all on
  public.accounts,
  public.application_events,
  public.applications,
  public.assessments,
  public.cv_documents,
  public.document_versions,
  public.jobs,
  public.notes,
  public.profile_versions
from anon;

-- Tables added later get the same signed-in access.
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
