-- Job Hunter, Milestone A schema.
-- Every user-owned row carries user_id = auth.users.id explicitly; RLS restricts
-- every table to its owner. Nothing here is shared between users.

create type public.application_stage as enum
  ('saved', 'preparing', 'applied', 'interviewing', 'offer', 'closed');

-- One row per candidate account. trial_started_at is set once, server-side,
-- at the first approved profile (first successful onboarding).
create table public.accounts (
  user_id uuid primary key references auth.users (id) on delete cascade,
  trial_started_at timestamptz,
  created_at timestamptz not null default now()
);

-- Uploaded CV files and the text we could extract from them.
create table public.cv_documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  storage_path text not null,
  filename text not null,
  mime_type text not null,
  size_bytes integer not null check (size_bytes > 0),
  parse_status text not null check (parse_status in ('parsed', 'no_text', 'failed')),
  extracted_text text,
  created_at timestamptz not null default now()
);

-- Profile versions. A draft can be edited; an approved version is immutable.
-- data: { full_name, email, phone, headline, location, years_experience,
--         skills: string[], facts: [{ id, kind, text }] }
-- preferences: { desired_roles, locations, work_arrangement, salary_preference, notice_period }
create table public.profile_versions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  version integer not null,
  status text not null check (status in ('draft', 'approved')),
  data jsonb not null,
  preferences jsonb not null default '{}'::jsonb,
  warnings jsonb not null default '[]'::jsonb,
  source_cv_id uuid references public.cv_documents (id) on delete set null,
  created_at timestamptz not null default now(),
  approved_at timestamptz,
  unique (user_id, version)
);
create unique index profile_versions_one_draft
  on public.profile_versions (user_id) where status = 'draft';

-- Jobs the candidate added themselves (pasted). Private to that user.
create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null check (length(title) between 1 and 300),
  company text not null check (length(company) between 1 and 300),
  location text,
  source_url text,
  compensation text,
  description text not null default '',
  created_at timestamptz not null default now()
);

create table public.applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  job_id uuid not null references public.jobs (id) on delete cascade,
  stage public.application_stage not null default 'saved',
  closed_reason text,
  next_action text,
  next_action_due date,
  employer_url text,
  awaiting_confirmation boolean not null default false,
  external_opened_at timestamptz,
  applied_at timestamptz,
  applied_provenance text check (applied_provenance in ('candidate_confirmed', 'manual_move')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, job_id),
  check (stage <> 'closed' or closed_reason is not null)
);

create table public.application_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  application_id uuid not null references public.applications (id) on delete cascade,
  kind text not null,
  from_stage public.application_stage,
  to_stage public.application_stage,
  provenance text not null default 'candidate_reported',
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table public.notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  application_id uuid not null references public.applications (id) on delete cascade,
  body text not null check (length(body) between 1 and 5000),
  created_at timestamptz not null default now()
);

-- Fit assessments, versioned against the profile version and method used.
create table public.assessments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  job_id uuid not null references public.jobs (id) on delete cascade,
  profile_version_id uuid not null references public.profile_versions (id) on delete cascade,
  method text not null,
  result jsonb not null,
  created_at timestamptz not null default now()
);

-- Prepared documents (CV wording changes, cover letters). The original CV and
-- profile are never modified by tailoring.
create table public.document_versions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  job_id uuid not null references public.jobs (id) on delete cascade,
  profile_version_id uuid not null references public.profile_versions (id) on delete cascade,
  kind text not null check (kind in ('cv_wording', 'cover_letter')),
  content jsonb not null,
  origin text not null check (origin in ('external_ai', 'manual')),
  reported_provider text,
  status text not null default 'draft' check (status in ('draft', 'approved')),
  usage_label text not null default 'prepared' check (usage_label in ('prepared', 'submitted')),
  claim_checks jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  approved_at timestamptz
);

create index on public.cv_documents (user_id);
create index on public.profile_versions (user_id, version desc);
create index on public.jobs (user_id, created_at desc);
create index on public.applications (user_id, stage);
create index on public.application_events (application_id, created_at);
create index on public.notes (application_id, created_at);
create index on public.assessments (job_id, created_at desc);
create index on public.document_versions (job_id, created_at desc);

-- Row-level security: owner-only on every table.
do $$
declare t text;
begin
  foreach t in array array['accounts','cv_documents','profile_versions','jobs',
    'applications','application_events','notes','assessments','document_versions']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format($p$create policy owner_select on public.%I for select to authenticated
      using (user_id = (select auth.uid()))$p$, t);
    execute format($p$create policy owner_insert on public.%I for insert to authenticated
      with check (user_id = (select auth.uid()))$p$, t);
    execute format($p$create policy owner_update on public.%I for update to authenticated
      using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))$p$, t);
    execute format($p$create policy owner_delete on public.%I for delete to authenticated
      using (user_id = (select auth.uid()))$p$, t);
  end loop;
end $$;

-- Approved profile versions are immutable, and trial start can only be set once.
create function public.guard_profile_version() returns trigger
language plpgsql as $$
begin
  if old.status = 'approved' then
    raise exception 'approved profile versions cannot be changed';
  end if;
  return new;
end $$;
create trigger profile_versions_immutable before update on public.profile_versions
  for each row execute function public.guard_profile_version();

create function public.guard_trial_start() returns trigger
language plpgsql as $$
begin
  if old.trial_started_at is not null
     and new.trial_started_at is distinct from old.trial_started_at then
    raise exception 'trial start cannot be changed once set';
  end if;
  return new;
end $$;
create trigger accounts_trial_once before update on public.accounts
  for each row execute function public.guard_trial_start();

-- Cross-table ownership: a child row must point at the same user's parent.
create function public.guard_same_owner() returns trigger
language plpgsql security definer set search_path = public as $$
declare owner uuid;
begin
  if tg_table_name = 'applications' or tg_table_name = 'assessments'
     or tg_table_name = 'document_versions' then
    select user_id into owner from public.jobs where id = new.job_id;
    if owner is distinct from new.user_id then raise exception 'job not owned by user'; end if;
  end if;
  if tg_table_name = 'application_events' or tg_table_name = 'notes' then
    select user_id into owner from public.applications where id = new.application_id;
    if owner is distinct from new.user_id then raise exception 'application not owned by user'; end if;
  end if;
  if tg_table_name = 'assessments' or tg_table_name = 'document_versions' then
    select user_id into owner from public.profile_versions where id = new.profile_version_id;
    if owner is distinct from new.user_id then raise exception 'profile not owned by user'; end if;
  end if;
  return new;
end $$;
create trigger applications_owner before insert or update on public.applications
  for each row execute function public.guard_same_owner();
create trigger assessments_owner before insert or update on public.assessments
  for each row execute function public.guard_same_owner();
create trigger document_versions_owner before insert or update on public.document_versions
  for each row execute function public.guard_same_owner();
create trigger application_events_owner before insert or update on public.application_events
  for each row execute function public.guard_same_owner();
create trigger notes_owner before insert or update on public.notes
  for each row execute function public.guard_same_owner();

-- Atomic "candidate confirmed submission": moves to Applied once, logs one event.
create function public.confirm_submission(p_application_id uuid)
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
  if app.applied_at is not null then
    update public.applications set awaiting_confirmation = false, updated_at = now()
      where id = app.id returning * into app;
    return app;
  end if;
  update public.applications
    set stage = case when stage in ('saved', 'preparing') then 'applied'::public.application_stage else stage end,
        applied_at = now(),
        applied_provenance = 'candidate_confirmed',
        awaiting_confirmation = false,
        updated_at = now()
    where id = app.id returning * into app;
  insert into public.application_events (user_id, application_id, kind, from_stage, to_stage, provenance)
    values (app.user_id, app.id, 'submission_confirmed', old_stage, app.stage, 'candidate_confirmed');
  return app;
end $$;

-- Private CV storage: each user can only touch objects under "<their uid>/".
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('cvs', 'cvs', false, 5242880,
  array['application/pdf',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document']);

create policy cvs_owner_select on storage.objects for select to authenticated
  using (bucket_id = 'cvs' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy cvs_owner_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'cvs' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy cvs_owner_delete on storage.objects for delete to authenticated
  using (bucket_id = 'cvs' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Create the account row when a user signs up.
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.accounts (user_id) values (new.id) on conflict do nothing;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Start the 30-day trial once, at the first approved profile. Server timestamp; retries are no-ops.
-- Users cannot write accounts directly (that would let them move their own trial date).
drop policy owner_insert on public.accounts;
drop policy owner_update on public.accounts;
drop policy owner_delete on public.accounts;

create function public.start_trial_if_needed() returns timestamptz
language plpgsql security definer set search_path = public as $$
declare started timestamptz;
begin
  update public.accounts set trial_started_at = now()
    where user_id = (select auth.uid()) and trial_started_at is null;
  select trial_started_at into started from public.accounts where user_id = (select auth.uid());
  return started;
end $$;
revoke all on function public.start_trial_if_needed() from public, anon;
grant execute on function public.start_trial_if_needed() to authenticated;

-- Self-service account deletion. Files are removed by the app through the Storage API
-- first; deleting the auth user cascades to every row above.
create function public.delete_my_account() returns void
language plpgsql security definer set search_path = public, auth as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not signed in'; end if;
  delete from auth.users where id = uid;
end $$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
