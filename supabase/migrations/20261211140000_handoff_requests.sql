-- R1 / JH-04: every request a candidate copies to their own AI app is saved first, and a pasted
-- reply must name the request it answers. The request records exactly what was shared: the
-- approved profile version, the job as it was, the chosen facts word for word, the package version
-- and a hash of those inputs. A matching request id is provenance only; it does not prove the AI
-- used only those facts, so claim checks and the candidate's review still apply.

create table public.handoff_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  job_id uuid not null references public.jobs (id) on delete cascade,
  profile_version_id uuid not null references public.profile_versions (id) on delete cascade,
  package_version text not null,
  job_snapshot jsonb not null,      -- {title, company, location, description}
  profile_header jsonb not null,    -- {full_name (only if included), headline, years_experience, skills}
  facts jsonb not null,             -- [{id, kind, text}] exactly as shared
  include_contact boolean not null,
  inputs_sha256 text not null,
  created_at timestamptz not null default now()
);
create index on public.handoff_requests (user_id, job_id, created_at desc);

alter table public.handoff_requests enable row level security;
-- Candidates can read their own requests. Only create_handoff_request() writes them, so the
-- recorded inputs come from the database, not from the browser.
create policy owner_select on public.handoff_requests for select to authenticated
  using (user_id = (select auth.uid()));
grant select on public.handoff_requests to authenticated;
revoke all on public.handoff_requests from anon;

create function public.create_handoff_request(p_job_id uuid, p_fact_ids text[], p_include_contact boolean, p_package_version text)
returns public.handoff_requests
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  j public.jobs;
  pv public.profile_versions;
  chosen jsonb;
  snapshot jsonb;
  header jsonb;
  r public.handoff_requests;
begin
  if uid is null then raise exception 'not signed in'; end if;
  if p_fact_ids is null or cardinality(p_fact_ids) = 0 then raise exception 'choose at least one fact'; end if;
  if cardinality(p_fact_ids) > 200 then raise exception 'too many facts'; end if;

  select * into j from public.jobs where id = p_job_id and user_id = uid;
  if not found then raise exception 'job not found'; end if;
  select * into pv from public.profile_versions
    where user_id = uid and status = 'approved' order by version desc limit 1;
  if not found then raise exception 'approve your profile first'; end if;

  -- Facts in profile order, only those chosen; unknown ids are refused rather than ignored.
  select coalesce(jsonb_agg(jsonb_build_object('id', f->>'id', 'kind', f->>'kind', 'text', f->>'text') order by ord), '[]'::jsonb)
    into chosen
    from jsonb_array_elements(pv.data->'facts') with ordinality as t(f, ord)
    where f->>'id' = any (p_fact_ids);
  if jsonb_array_length(chosen) <> (select count(distinct x) from unnest(p_fact_ids) x) then
    raise exception 'unknown fact';
  end if;

  snapshot := jsonb_build_object('title', j.title, 'company', j.company, 'location', j.location, 'description', j.description);
  header := jsonb_build_object(
    'full_name', case when p_include_contact then pv.data->'full_name' else 'null'::jsonb end,
    'headline', pv.data->'headline',
    'years_experience', pv.data->'years_experience',
    'skills', coalesce(pv.data->'skills', '[]'::jsonb));

  insert into public.handoff_requests (user_id, job_id, profile_version_id, package_version, job_snapshot,
                                       profile_header, facts, include_contact, inputs_sha256)
  values (uid, j.id, pv.id, p_package_version, snapshot, header, chosen, p_include_contact,
          encode(sha256(convert_to(jsonb_build_object('v', p_package_version, 'job', snapshot, 'profile_version', pv.id,
                                                       'header', header, 'facts', chosen)::text, 'UTF8')), 'hex'))
  returning * into r;
  return r;
end $$;
revoke all on function public.create_handoff_request(uuid, text[], boolean, text) from public, anon;
grant execute on function public.create_handoff_request(uuid, text[], boolean, text) to authenticated;

-- Drafts record which request they answer. One cover letter and one wording sheet per request,
-- so pasting the same reply twice cannot create duplicates.
alter table public.document_versions
  add column handoff_request_id uuid references public.handoff_requests (id) on delete set null;
create unique index document_versions_one_per_request on public.document_versions (handoff_request_id, kind)
  where handoff_request_id is not null;

-- A draft can only name a request for the same user, job and profile version.
create function public.guard_document_request() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.handoff_request_id is not null and not exists (
    select 1 from public.handoff_requests r
    where r.id = new.handoff_request_id and r.user_id = new.user_id
      and r.job_id = new.job_id and r.profile_version_id = new.profile_version_id
  ) then
    raise exception 'request does not match this document';
  end if;
  return new;
end $$;
create trigger document_versions_request before insert or update of handoff_request_id on public.document_versions
  for each row execute function public.guard_document_request();
