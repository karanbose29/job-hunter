-- Proactive assistant: when a candidate skips a match on Hunt and says why, similar jobs sort lower.
-- A rule names a company, a place or an exact job title. Rules never hide anything and never put a
-- weaker fit above a stronger one: they only order jobs that fit equally well (src/lib/sort-rules.ts).
-- The candidate sees every rule on their profile and can remove it.
--
-- Additive and safe to run twice. The live app keeps working before its code is merged: it reads none
-- of this.

create table if not exists public.hunt_sort_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('company', 'place', 'title')),
  -- As the candidate saw it, for the profile list: "Swiggy", "Bengaluru", "Senior Product Manager".
  value text not null check (length(btrim(value)) between 1 and 300),
  -- What jobs are matched on: company_key() for a company (the same spellings as the watchlist and
  -- contacts), otherwise lower case with spaces squeezed.
  match_key text generated always as (
    case kind when 'company' then public.company_key(value)
    else pg_catalog.lower(pg_catalog.regexp_replace(pg_catalog.btrim(value), '\s+', ' ', 'g')) end
  ) stored,
  created_at timestamptz not null default now(),
  unique (user_id, kind, match_key),
  check (match_key <> '')
);

alter table public.hunt_sort_rules enable row level security;
drop policy if exists hunt_sort_rules_own on public.hunt_sort_rules;
create policy hunt_sort_rules_own on public.hunt_sort_rules for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
-- Rules are added and removed, never changed.
revoke all on public.hunt_sort_rules from anon, authenticated;
grant select, insert, delete on public.hunt_sort_rules to authenticated;

-- At most 100 rules each, checked under a lock so two requests at once cannot pass together.
create or replace function public.limit_hunt_sort_rules() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtext('hunt_sort_rules:' || new.user_id::text));
  if (select count(*) from public.hunt_sort_rules where user_id = new.user_id) >= 100 then
    raise exception 'sort rule limit reached';
  end if;
  return new;
end $$;
revoke all on function public.limit_hunt_sort_rules() from public, anon, authenticated;
drop trigger if exists hunt_sort_rules_limit on public.hunt_sort_rules;
create trigger hunt_sort_rules_limit before insert on public.hunt_sort_rules
  for each row execute function public.limit_hunt_sort_rules();

-- Same freeze as every other table of the candidate's while their account is being deleted.
drop trigger if exists zz_refuse_while_deleting on public.hunt_sort_rules;
create trigger zz_refuse_while_deleting before insert or update on public.hunt_sort_rules
  for each row execute function public.refuse_while_deleting();
