-- Role title bank: job titles candidates use that are not on Job Hunter's role list, for the
-- founder to review on /admin. Approved titles are offered to everyone in the role picker.
--
-- Only the title and how many candidates added it are kept, never who. A title is counted when a
-- candidate approves a profile whose roles include it and their previous approved profile did not,
-- so saving the same roles again does not count twice. Typed titles can be typos, jokes or name a
-- person, so nothing reaches anyone else's list until the founder approves it.
--
-- Titles already on the role list are counted too (the list lives in the app, not here); /admin
-- hides them.

create table public.role_title_bank (
  key text primary key,
  title text not null check (char_length(title) between 1 and 80),
  uses integer not null default 0 check (uses >= 0),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  approved_title text check (approved_title is null or (char_length(approved_title) between 1 and 80 and approved_title !~ ',')),
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  reviewed_at timestamptz,
  check (status <> 'approved' or approved_title is not null)
);
alter table public.role_title_bank enable row level security;
revoke all on public.role_title_bank from public, anon, authenticated;

-- What an admin approved or rejected: the title, so the log can say which.
alter table public.admin_log add column if not exists detail text check (detail is null or char_length(detail) <= 200);

-- How a title is compared: lower case, single spaces.
create function public.role_title_key(p text) returns text
language sql immutable set search_path = public as $$
  select lower(regexp_replace(btrim(coalesce(p, '')), '\s+', ' ', 'g'))
$$;

-- The roles in a profile's preferences (a comma-separated text field), one row each, tidied by the
-- app already. Anything without a letter or longer than 80 characters is left out.
create function public.role_titles_in(p jsonb) returns setof text
language sql immutable set search_path = public as $$
  select distinct on (public.role_title_key(t)) regexp_replace(btrim(t), '\s+', ' ', 'g')
  from unnest(string_to_array(coalesce(p->>'desired_roles', ''), ',')) t
  where btrim(t) ~ '[[:alpha:]]' and char_length(btrim(t)) <= 80
$$;

create function public.record_role_titles() returns trigger
language plpgsql security definer set search_path = public as $$
declare before jsonb;
begin
  select v.preferences into before from public.profile_versions v
    where v.user_id = new.user_id and v.status = 'approved' and v.version < new.version
    order by v.version desc limit 1;
  insert into public.role_title_bank as b (key, title, uses)
    select public.role_title_key(t), t, 1 from public.role_titles_in(new.preferences) t
    where public.role_title_key(t) not in (select public.role_title_key(x) from public.role_titles_in(coalesce(before, '{}'::jsonb)) x)
  on conflict (key) do update set uses = b.uses + 1, last_seen = now();
  return new;
end $$;
revoke all on function public.record_role_titles() from public, anon, authenticated;
create trigger profile_approved_role_titles after update of status on public.profile_versions
  for each row when (old.status = 'draft' and new.status = 'approved')
  execute function public.record_role_titles();

-- Start from the roles in everyone's current approved profile.
insert into public.role_title_bank as b (key, title, uses)
  select public.role_title_key(t), min(t), count(*)
  from (
    select distinct on (v.user_id) v.preferences from public.profile_versions v
    where v.status = 'approved' order by v.user_id, v.version desc
  ) cur, lateral public.role_titles_in(cur.preferences) t
  group by 1
on conflict (key) do nothing;

-- Approved titles, for the role picker. Signed-in candidates only.
create function public.approved_role_titles() returns setof text
language sql stable security definer set search_path = public as $$
  select distinct approved_title from public.role_title_bank where status = 'approved' order by 1 limit 500
$$;
revoke all on function public.approved_role_titles() from public, anon;
grant execute on function public.approved_role_titles() to authenticated;

-- Admin: the bank, most used first.
create function public.admin_list_role_titles() returns table (
  key text, title text, uses integer, status text, approved_title text, last_seen timestamptz
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return query select b.key, b.title, b.uses, b.status, b.approved_title, b.last_seen
    from public.role_title_bank b order by b.uses desc, b.last_seen desc limit 1000;
end $$;
revoke all on function public.admin_list_role_titles() from public, anon;
grant execute on function public.admin_list_role_titles() to authenticated;

-- Admin: approve a title (under the name given, which the app tidies), or reject it. Rejecting an
-- approved title takes it off everyone's list; roles candidates already chose stay as they are.
create function public.admin_review_role_title(p_key text, p_approve boolean, p_title text default null) returns void
language plpgsql volatile security definer set search_path = public as $$
declare name text := regexp_replace(btrim(coalesce(p_title, '')), '\s+', ' ', 'g');
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if p_approve is null then raise exception 'approve or reject'; end if;
  if p_approve and (char_length(name) not between 1 and 80 or name ~ ',' or name !~ '[[:alpha:]]') then
    raise exception 'a title needs 1 to 80 characters, with a letter and no comma';
  end if;
  update public.role_title_bank set
      status = case when p_approve then 'approved' else 'rejected' end,
      approved_title = case when p_approve then name else null end,
      reviewed_at = now()
    where key = p_key;
  if not found then raise exception 'title not found'; end if;
  insert into public.admin_log (admin_id, action, detail)
    values (auth.uid(), case when p_approve then 'role_approve' else 'role_reject' end, case when p_approve then name else (select title from public.role_title_bank where key = p_key) end);
end $$;
revoke all on function public.admin_review_role_title(text, boolean, text) from public, anon;
grant execute on function public.admin_review_role_title(text, boolean, text) to authenticated;

-- Admin: the log, as in 20261226100000_admin_controls.sql, with the detail.
drop function public.admin_list_log(integer);
create function public.admin_list_log(p_limit integer default 50) returns table (
  at timestamptz, action text, amount integer, admin_email text, target_email text, target_name text, detail text
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return query
    select l.at, l.action, l.amount, b.email::text, t.email::text,
      nullif(btrim(coalesce(t.raw_user_meta_data->>'full_name', t.raw_user_meta_data->>'name', '')), ''), l.detail
    from public.admin_log l
      left join auth.users b on b.id = l.admin_id
      left join auth.users t on t.id = l.target_user
    order by l.at desc, l.id desc
    limit greatest(1, least(200, coalesce(p_limit, 50)));
end $$;
revoke all on function public.admin_list_log(integer) from public, anon;
grant execute on function public.admin_list_log(integer) to authenticated;
