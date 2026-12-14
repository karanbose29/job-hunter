-- Referral graph: contacts can be imported from files the candidate exports themselves (LinkedIn
-- Connections.csv, Google Contacts CSV, vCard), and are matched by company to the jobs they are
-- looking at. Job Hunter still never contacts anyone, and reads no account of theirs.
--
-- Safe to run twice. The code already live keeps working with it: every new column has a default.

-- One spelling of a company name, so "Razorpay Software Pvt. Ltd." and "Razorpay Software" meet.
-- companyKey() in src/lib/referrals.ts does the same; a database test compares the two.
create or replace function public.company_key(p_name text) returns text
language sql immutable parallel safe set search_path = '' as $$
  select pg_catalog.regexp_replace(
    pg_catalog.btrim(pg_catalog.regexp_replace(
      pg_catalog.regexp_replace(pg_catalog.replace(pg_catalog.lower(p_name), '&', ' and '), '[.''’`]', '', 'g'),
      '[-\s,;:/\\()\[\]{}|"“”*+!?#@_–—]+', ' ', 'g')),
    '( (and|inc|incorporated|llc|llp|lp|ltd|limited|pvt|private|corp|corporation|co|company|plc|gmbh|ag|sa|bv|nv|pte|pty|srl|ab|oy|kk))+$', '')
$$;

-- The same LinkedIn profile, however its link was written. Null when the link is not one.
create or replace function public.linkedin_key(p_url text) returns text
language sql immutable parallel safe set search_path = '' as $$
  select 'https://www.linkedin.com/in/' || pg_catalog.lower(pg_catalog.substring(p_url, '(?i)^https://(?:[a-z0-9-]+\.)?linkedin\.com/in/([^/?#\s]+)'))
$$;

-- Both are worked out from what the candidate sees and edits (company, profile_url), so they
-- cannot drift from it.
alter table public.contacts
  add column if not exists company_normalized text generated always as (public.company_key(company)) stored,
  add column if not exists linkedin_url text generated always as (public.linkedin_key(profile_url)) stored,
  add column if not exists source text not null default 'manual'
    check (source in ('manual', 'linkedin_csv', 'google_contacts', 'vcf')),
  -- 1 = weak or 2nd-degree, 2 = acquaintance, 3 = strong, such as a former colleague. Set by the candidate.
  add column if not exists relationship_strength smallint not null default 2
    check (relationship_strength between 1 and 3);

create index if not exists contacts_by_company on public.contacts (user_id, company_normalized) where company_normalized <> '';
create index if not exists contacts_by_linkedin on public.contacts (user_id, linkedin_url) where linkedin_url is not null;

-- Same rule as before (a candidate reads and writes only their own contacts), with auth.uid()
-- worked out once a query instead of once a row, now that there can be thousands.
alter table public.contacts enable row level security;
drop policy if exists contacts_own on public.contacts;
create policy contacts_own on public.contacts for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- The limit goes from 1,000 to 5,000 contacts, and is checked once for a whole import instead of
-- once a row. After the insert and under the lock, so two imports at once cannot pass it together.
create or replace function public.limit_contacts_import() returns trigger
language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  for u in select distinct user_id from added order by 1 loop
    perform pg_advisory_xact_lock(hashtext('contacts:' || u::text));
    if (select count(*) from public.contacts where user_id = u) > 5000 then
      raise exception 'contact limit reached';
    end if;
  end loop;
  return null;
end $$;
drop trigger if exists contacts_limit on public.contacts;
create trigger contacts_limit after insert on public.contacts
  referencing new table as added for each statement execute function public.limit_contacts_import();
drop function if exists public.limit_contacts();

-- Save one part of an import, all or nothing: new people, and blanks filled in on people already
-- there (nothing they have is overwritten). Runs as the candidate, so row-level security applies.
create or replace function public.import_contacts(p_source text, p_new jsonb, p_fill jsonb)
returns jsonb
language plpgsql security invoker set search_path = public as $$
declare uid uuid := auth.uid();
declare v_added integer;
declare v_filled integer;
begin
  if uid is null then raise exception 'not signed in'; end if;
  if p_source not in ('linkedin_csv', 'google_contacts', 'vcf') then raise exception 'unknown source'; end if;
  if jsonb_typeof(p_new) <> 'array' or jsonb_typeof(p_fill) <> 'array' then raise exception 'items must be an array'; end if;
  if jsonb_array_length(p_new) + jsonb_array_length(p_fill) > 1000 then raise exception 'too many items'; end if;
  perform pg_advisory_xact_lock(hashtext('contacts:' || uid::text));

  insert into public.contacts (user_id, name, company, title, email, profile_url, source)
    select uid, i->>'name', coalesce(i->>'company', ''), coalesce(i->>'title', ''), coalesce(i->>'email', ''), coalesce(i->>'profile_url', ''), p_source
    from jsonb_array_elements(p_new) i
    -- Added by another tab since the app compared the file with what was there.
    where not exists (select 1 from public.contacts c where c.user_id = uid and c.linkedin_url = public.linkedin_key(i->>'profile_url'));
  get diagnostics v_added = row_count;

  update public.contacts c set
      company = case when c.company = '' then coalesce(i.value->>'company', '') else c.company end,
      title = case when c.title = '' then coalesce(i.value->>'title', '') else c.title end,
      email = case when c.email = '' then coalesce(i.value->>'email', '') else c.email end,
      profile_url = case when c.profile_url = '' then coalesce(i.value->>'profile_url', '') else c.profile_url end
    from jsonb_array_elements(p_fill) i
    where c.id = (i.value->>'id')::uuid and c.user_id = uid;
  get diagnostics v_filled = row_count;
  return jsonb_build_object('added', v_added, 'filled', v_filled);
end $$;

-- Take back an import. People the candidate has put on a job, given a task, or written about stay.
create or replace function public.remove_imported_contacts(p_source text)
returns integer
language plpgsql security invoker set search_path = public as $$
declare uid uuid := auth.uid();
declare n integer;
begin
  if uid is null then raise exception 'not signed in'; end if;
  if p_source not in ('linkedin_csv', 'google_contacts', 'vcf') then raise exception 'unknown source'; end if;
  delete from public.contacts c
    where c.user_id = uid and c.source = p_source and c.notes = '' and c.how_we_know = ''
      and not exists (select 1 from public.application_contacts a where a.contact_id = c.id)
      and not exists (select 1 from public.tasks t where t.contact_id = c.id);
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.import_contacts(text, jsonb, jsonb), public.remove_imported_contacts(text), public.limit_contacts_import() from public, anon;
grant execute on function public.import_contacts(text, jsonb, jsonb), public.remove_imported_contacts(text) to authenticated;
