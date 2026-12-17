-- The candidate funnel on /admin: how many accounts reach each step, from what the app already
-- stores. Signed up, CV in (uploaded or built), profile approved, prepared at least one job, applied
-- to at least one; plus active in the last 7 days and applications tracked.
-- Counts only: no names, no content. The same people as the Users tab (accounts in the bin are left
-- out), and the same folder and join-link filters (admin_people). Safe to run twice.

create index if not exists document_versions_user_idx on public.document_versions (user_id, created_at desc);
create index if not exists application_events_user_idx on public.application_events (user_id, created_at desc);

create or replace function public.admin_funnel(p_filter jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  f jsonb := jsonb_strip_nulls(jsonb_build_object('batch', p_filter->>'batch', 'source', p_filter->>'source'));
  week timestamptz := now() - interval '7 days';
  r jsonb;
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  with p as (select user_id, last_sign_in_at, approved from public.admin_people(f)),
  s as (
    select p.user_id, p.approved,
      exists (select 1 from public.cv_documents c where c.user_id = p.user_id)
        or exists (select 1 from public.profile_versions v where v.user_id = p.user_id) as cv_in,
      exists (select 1 from public.document_versions d where d.user_id = p.user_id) as prepared,
      exists (select 1 from public.applications a where a.user_id = p.user_id
        and (a.applied_at is not null or a.stage in ('applied', 'interviewing', 'offer', 'on_hold'))) as applied,
      coalesce(p.last_sign_in_at >= week, false)
        or exists (select 1 from public.application_events e where e.user_id = p.user_id and e.created_at >= week)
        or exists (select 1 from public.document_versions d where d.user_id = p.user_id and d.created_at >= week) as active
    from p)
  select jsonb_build_object(
    'signed_up', count(*),
    'cv_in', count(*) filter (where cv_in),
    'approved', count(*) filter (where approved),
    'prepared', count(*) filter (where prepared),
    'applied', count(*) filter (where applied),
    'active_7d', count(*) filter (where active),
    'applications', (select count(*) from public.applications a where a.user_id in (select user_id from p)),
    'applications_applied', (select count(*) from public.applications a where a.user_id in (select user_id from p)
      and (a.applied_at is not null or a.stage in ('applied', 'interviewing', 'offer', 'on_hold'))))
  into r from s;
  return r;
end $$;
revoke all on function public.admin_funnel(jsonb) from public, anon;
grant execute on function public.admin_funnel(jsonb) to authenticated;
