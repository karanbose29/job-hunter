-- Update and partner offer emails (privacy notice, "Emails we send you"). Both are on unless the
-- candidate turns them off, in Settings or from the unsubscribe link every such email carries.
-- Account emails and alerts are not affected. Each account gets a row (and its private
-- unsubscribe token) at sign-up; existing accounts get one here.

create table public.email_choices (
  user_id uuid primary key references auth.users (id) on delete cascade,
  updates boolean not null default true,
  offers boolean not null default true,
  unsubscribe_token uuid not null default gen_random_uuid() unique,
  -- When the candidate last stopped emails from a link, for any later question about consent.
  unsubscribed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.email_choices enable row level security;
create policy email_choices_own_read on public.email_choices for select to authenticated using (user_id = auth.uid());
-- Candidates read their own row; every change goes through the functions below.
revoke all on public.email_choices from anon, authenticated;
grant select on public.email_choices to authenticated;

create trigger email_choices_touch before update on public.email_choices for each row execute function public.touch_updated_at();
create trigger zz_refuse_while_deleting before insert or update on public.email_choices
  for each row execute function public.refuse_while_deleting();

-- Accounts part-way through deletion are left out: they are locked, and about to go.
insert into public.email_choices (user_id)
  select u.id from auth.users u where not exists (select 1 from public.account_deletions d where d.user_id = u.id)
  on conflict do nothing;

create function public.handle_new_user_email_choices() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.email_choices (user_id) values (new.id) on conflict do nothing;
  return new;
end $$;
revoke all on function public.handle_new_user_email_choices() from public, anon, authenticated;
create trigger on_auth_user_created_email_choices after insert on auth.users
  for each row execute function public.handle_new_user_email_choices();

create function public.save_email_choices(p_updates boolean, p_offers boolean) returns public.email_choices
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); r public.email_choices;
begin
  if uid is null then raise exception 'not signed in'; end if;
  insert into public.email_choices (user_id, updates, offers) values (uid, p_updates, p_offers)
  on conflict (user_id) do update set updates = excluded.updates, offers = excluded.offers
  returning * into r;
  return r;
end $$;
revoke all on function public.save_email_choices(boolean, boolean) from public, anon;
grant execute on function public.save_email_choices(boolean, boolean) to authenticated;

-- From the link in an update or offer email: no sign-in, only the candidate's private token.
-- Stops both kinds, as the privacy notice says.
create function public.unsubscribe_marketing(p_token uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update public.email_choices set updates = false, offers = false, unsubscribed_at = now() where unsubscribe_token = p_token;
  get diagnostics n = row_count;
  return n > 0;
end $$;
revoke all on function public.unsubscribe_marketing(uuid) from public;
grant execute on function public.unsubscribe_marketing(uuid) to anon, authenticated;
