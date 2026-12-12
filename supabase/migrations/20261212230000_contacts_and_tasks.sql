-- B1: the candidate's own contacts, the people on each application (with referral status),
-- and follow-up tasks. Everything is entered by the candidate; nothing is imported or scraped,
-- and Job Hunter never contacts anyone.

create table public.contacts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 200),
  company text not null default '' check (length(company) <= 200),
  title text not null default '' check (length(title) <= 200),
  email text not null default '' check (length(email) <= 320 and (email = '' or email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  phone text not null default '' check (length(phone) <= 50),
  profile_url text not null default '' check (length(profile_url) <= 500 and (profile_url = '' or profile_url ~ '^https://')),
  how_we_know text not null default '' check (length(how_we_know) <= 500),
  notes text not null default '' check (length(notes) <= 5000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index contacts_by_name on public.contacts (user_id, lower(name), id);

create table public.application_contacts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  application_id uuid not null references public.applications (id) on delete cascade,
  contact_id uuid not null references public.contacts (id) on delete cascade,
  role text not null default 'other' check (role in ('recruiter', 'hiring_manager', 'referrer', 'interviewer', 'other')),
  -- Only for a referrer: where the referral stands, as the candidate reports it.
  referral_status text check (referral_status in ('not_asked', 'asked', 'agreed', 'referred', 'declined')),
  last_contacted_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (application_id, contact_id),
  check (role = 'referrer' or referral_status is null)
);
create index application_contacts_by_contact on public.application_contacts (contact_id);

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 300),
  due_on date,
  done_at timestamptz,
  application_id uuid references public.applications (id) on delete cascade,
  contact_id uuid references public.contacts (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index tasks_open on public.tasks (user_id, due_on nulls last, id) where done_at is null;
create index tasks_by_application on public.tasks (application_id);
create index tasks_by_contact on public.tasks (contact_id);

alter table public.contacts enable row level security;
alter table public.application_contacts enable row level security;
alter table public.tasks enable row level security;

create policy contacts_own on public.contacts for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy application_contacts_own on public.application_contacts for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy tasks_own on public.tasks for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

revoke all on public.contacts, public.application_contacts, public.tasks from anon;
grant select, insert, update, delete on public.contacts, public.application_contacts, public.tasks to authenticated;

-- Linked rows must belong to the same candidate.
create function public.guard_crm_owner() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.application_id is not null
     and not exists (select 1 from public.applications where id = new.application_id and user_id = new.user_id) then
    raise exception 'application not owned by user';
  end if;
  if new.contact_id is not null
     and not exists (select 1 from public.contacts where id = new.contact_id and user_id = new.user_id) then
    raise exception 'contact not owned by user';
  end if;
  return new;
end $$;
create trigger application_contacts_owner before insert or update on public.application_contacts
  for each row execute function public.guard_crm_owner();
create trigger tasks_owner before insert or update on public.tasks
  for each row execute function public.guard_crm_owner();

-- Limits: 1,000 contacts; 500 open tasks (so the task list shows them all) and 5,000 in all.
create function public.limit_contacts() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtext('contacts:' || new.user_id::text));
  if (select count(*) from public.contacts where user_id = new.user_id) >= 1000 then
    raise exception 'contact limit reached';
  end if;
  return new;
end $$;
create trigger contacts_limit before insert on public.contacts for each row execute function public.limit_contacts();

create function public.limit_tasks() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtext('tasks:' || new.user_id::text));
  if tg_op = 'INSERT' and (select count(*) from public.tasks where user_id = new.user_id) >= 5000 then
    raise exception 'task limit reached';
  end if;
  if new.done_at is null and (tg_op = 'INSERT' or old.done_at is not null)
     and (select count(*) from public.tasks where user_id = new.user_id and done_at is null) >= 500 then
    raise exception 'open task limit reached';
  end if;
  return new;
end $$;
create trigger tasks_limit before insert or update of done_at on public.tasks for each row execute function public.limit_tasks();

create trigger contacts_touch before update on public.contacts for each row execute function public.touch_updated_at();
create trigger application_contacts_touch before update on public.application_contacts for each row execute function public.touch_updated_at();
create trigger tasks_touch before update on public.tasks for each row execute function public.touch_updated_at();

create trigger zz_refuse_while_deleting before insert or update on public.contacts
  for each row execute function public.refuse_while_deleting();
create trigger zz_refuse_while_deleting before insert or update on public.application_contacts
  for each row execute function public.refuse_while_deleting();
create trigger zz_refuse_while_deleting before insert or update on public.tasks
  for each row execute function public.refuse_while_deleting();
