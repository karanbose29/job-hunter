-- B3 (third slice): reusable answers to application questions, and message drafts per
-- application (outreach, follow-up, thank-you). Both are the candidate's own text. Nothing is ever
-- sent: the app only copies a draft or opens the candidate's own email app.

create table public.saved_answers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  question text not null check (length(question) between 1 and 300),
  answer text not null default '' check (length(answer) <= 4000),
  -- Approved profile facts the answer was started from (F-ids), for the candidate's reference.
  fact_ids text[] not null default '{}' check (cardinality(fact_ids) <= 20),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index saved_answers_one_per_question on public.saved_answers (user_id, lower(question));

create table public.message_drafts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  application_id uuid not null references public.applications (id) on delete cascade,
  kind text not null check (kind in ('outreach', 'follow_up', 'thank_you')),
  subject text not null default '' check (length(subject) <= 300),
  body text not null default '' check (length(body) <= 6000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (application_id, kind)
);

alter table public.saved_answers enable row level security;
alter table public.message_drafts enable row level security;

create policy saved_answers_own on public.saved_answers for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy message_drafts_own on public.message_drafts for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

revoke all on public.saved_answers, public.message_drafts from anon;
grant select, insert, update, delete on public.saved_answers, public.message_drafts to authenticated;

-- A draft must belong to the same candidate's application.
create function public.guard_draft_owner() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.applications where id = new.application_id and user_id = new.user_id) then
    raise exception 'application not owned by user';
  end if;
  return new;
end $$;
create trigger message_drafts_owner before insert or update on public.message_drafts
  for each row execute function public.guard_draft_owner();

-- At most 100 saved answers per candidate.
create function public.limit_saved_answers() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtext('saved_answers:' || new.user_id::text));
  if (select count(*) from public.saved_answers where user_id = new.user_id) >= 100 then
    raise exception 'answer limit reached';
  end if;
  return new;
end $$;
create trigger saved_answers_limit before insert on public.saved_answers
  for each row execute function public.limit_saved_answers();

create function public.touch_updated_at() returns trigger
language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  return new;
end $$;
create trigger saved_answers_touch before update on public.saved_answers for each row execute function public.touch_updated_at();
create trigger message_drafts_touch before update on public.message_drafts for each row execute function public.touch_updated_at();

create trigger zz_refuse_while_deleting before insert or update on public.saved_answers
  for each row execute function public.refuse_while_deleting();
create trigger zz_refuse_while_deleting before insert or update on public.message_drafts
  for each row execute function public.refuse_while_deleting();
