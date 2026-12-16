-- Controlled beta: anyone can create an account from a shared link, and new accounts wait for
-- the founder's approval before they can use Job Hunter.
--
-- While beta_settings.approval_required is on, a new account starts as 'waiting', unless its email
-- is on beta_invites or it came with a beta_codes code that has uses left; those are approved at
-- once. Waiting accounts see only the waiting page (and Settings, to delete the account) and
-- cannot agree to Job Hunter's AI, so they cannot spend AI credit. The founder approves or
-- declines them on /admin. Accounts still waiting, or declined, are deleted after 30 days.
--
-- Off by default: every account is approved, so deploying this changes nothing.
--   update public.beta_settings set approval_required = true;
-- Make yourself an admin (your user id is in Authentication → Users):
--   insert into public.app_admins (user_id) values ('<your user id>');
-- Approve an email or a group at once, without waiting:
--   insert into public.beta_invites (email, wave) values ('someone@example.com', 'wave-1');
--   insert into public.beta_codes (code, wave, max_uses) values ('FRIENDS', 'wave-1', 25);

create table public.beta_settings (
  id boolean primary key default true check (id),
  approval_required boolean not null default false,
  updated_at timestamptz not null default now()
);
insert into public.beta_settings (id) values (true) on conflict do nothing;
create trigger beta_settings_touch before update on public.beta_settings for each row execute function public.touch_updated_at();

-- Emails approved as soon as they sign up. Removed when the account is deleted (privacy notice).
create table public.beta_invites (
  email text primary key check (email = lower(btrim(email)) and email like '%_@_%'),
  wave text,
  note text,
  created_at timestamptz not null default now(),
  joined_at timestamptz
);

-- Codes that skip the waiting list, typed at sign-up or carried by a /join link (?code=).
create table public.beta_codes (
  code text primary key check (code = upper(btrim(code)) and length(code) between 4 and 40),
  wave text,
  max_uses integer not null default 25 check (max_uses > 0),
  uses integer not null default 0 check (uses >= 0),
  expires_at timestamptz,
  created_at timestamptz not null default now()
);

-- Every account's place in the beta. No row means approved (accounts from before this table).
create table public.beta_access (
  user_id uuid primary key references auth.users (id) on delete cascade,
  status text not null check (status in ('waiting', 'approved', 'declined')),
  -- How it was approved: open (no approval needed), invited_email, code, admin, existing.
  how text check (how in ('open', 'invited_email', 'code', 'admin', 'existing')),
  -- The group link it came from (/join/<group>), for seeing which groups bring people.
  join_source text check (join_source ~ '^[a-z0-9-]{1,60}$'),
  invite_code text,
  -- Asked on the waiting page, to help decide.
  wanted_role text check (char_length(wanted_role) <= 100),
  wanted_city text check (char_length(wanted_city) <= 100),
  requested_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references auth.users (id) on delete set null,
  approval_emailed_at timestamptz
);
create index beta_access_status on public.beta_access (status, requested_at);

-- Who can open /admin. Added by hand in the SQL editor.
create table public.app_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  added_at timestamptz not null default now()
);

-- Every approve and decline. Holds ids only, no names or emails.
create table public.admin_log (
  id bigint generated always as identity primary key,
  admin_id uuid references auth.users (id) on delete set null,
  action text not null,
  target_user uuid,
  at timestamptz not null default now()
);

alter table public.beta_settings enable row level security;
alter table public.beta_invites enable row level security;
alter table public.beta_codes enable row level security;
alter table public.beta_access enable row level security;
alter table public.app_admins enable row level security;
alter table public.admin_log enable row level security;
revoke all on public.beta_settings, public.beta_invites, public.beta_codes, public.beta_access, public.app_admins, public.admin_log
  from public, anon, authenticated;
-- Candidates read their own row; every change goes through the functions below.
create policy beta_access_own_read on public.beta_access for select to authenticated using (user_id = auth.uid());
grant select on public.beta_access to authenticated;

-- Existing accounts keep working.
insert into public.beta_access (user_id, status, how)
  select id, 'approved', 'existing' from auth.users on conflict do nothing;

create function public.beta_code_normal(p text) returns text
language sql immutable set search_path = public as $$ select upper(btrim(coalesce(p, ''))) $$;

create function public.beta_source_normal(p text) returns text
language sql immutable set search_path = public as $$
  select nullif(left(regexp_replace(lower(btrim(coalesce(p, ''))), '[^a-z0-9-]', '', 'g'), 60), '')
$$;

-- Uses up one use of a code if it is valid. Internal.
create function public.beta_take_code(p_code text) returns boolean
language plpgsql volatile security definer set search_path = public as $$
begin
  if p_code = '' then return false; end if;
  update public.beta_codes set uses = uses + 1
    where code = p_code and uses < max_uses and (expires_at is null or expires_at > now());
  return found;
end $$;
revoke all on function public.beta_take_code(text) from public, anon, authenticated;

-- At sign-up: approved, or waiting. Email sign-ups can carry the group and code in their metadata;
-- Google and LinkedIn sign-ups cannot, so the waiting page hands them over (claim_join).
create function public.handle_new_user_beta_access() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  em text := lower(btrim(coalesce(new.email, '')));
  cd text := public.beta_code_normal(new.raw_user_meta_data->>'invite_code');
  st text := 'approved';
  hw text := 'open';
begin
  if coalesce((select approval_required from public.beta_settings where id), false) then
    st := 'waiting'; hw := null;
    if em <> '' then
      update public.beta_invites set joined_at = coalesce(joined_at, now()) where email = em;
      if found then st := 'approved'; hw := 'invited_email'; end if;
    end if;
    if st = 'waiting' and public.beta_take_code(cd) then st := 'approved'; hw := 'code'; end if;
  end if;
  insert into public.beta_access (user_id, status, how, join_source, invite_code, decided_at)
    values (new.id, st, hw, public.beta_source_normal(new.raw_user_meta_data->>'join_source'),
            nullif(cd, ''), case when st = 'approved' then now() end)
    on conflict do nothing;
  return new;
end $$;
revoke all on function public.handle_new_user_beta_access() from public, anon, authenticated;
create trigger on_auth_user_created_beta_access after insert on auth.users
  for each row execute function public.handle_new_user_beta_access();

-- Whether an account may use Job Hunter. Internal.
create function public.beta_has_access(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select not exists (select 1 from public.beta_access where user_id = p_user and status <> 'approved')
$$;
revoke all on function public.beta_has_access(uuid) from public, anon, authenticated;

-- Whether new accounts wait for approval, for the sign-in page.
create function public.approval_required() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select approval_required from public.beta_settings where id), false)
$$;
revoke all on function public.approval_required() from public;
grant execute on function public.approval_required() to anon, authenticated;

-- From the waiting page: record the group link and use a code the browser kept from a /join link,
-- or one typed there. The group is recorded once; a code only helps a waiting account.
-- Returns {status, code_ok}.
create function public.claim_join(p_source text, p_code text) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  cd text := public.beta_code_normal(p_code);
  st text;
  ok boolean := false;
begin
  if me is null then raise exception 'not signed in' using errcode = 'insufficient_privilege'; end if;
  update public.beta_access set join_source = coalesce(join_source, public.beta_source_normal(p_source))
    where user_id = me returning status into st;
  if st = 'waiting' and public.beta_take_code(cd) then
    update public.beta_access set status = 'approved', how = 'code', invite_code = cd, decided_at = now() where user_id = me;
    st := 'approved'; ok := true;
  end if;
  return jsonb_build_object('status', coalesce(st, 'approved'), 'code_ok', ok);
end $$;
revoke all on function public.claim_join(text, text) from public, anon;
grant execute on function public.claim_join(text, text) to authenticated;

-- From the waiting page: what the person is looking for, to help decide.
create function public.save_join_details(p_role text, p_city text) returns void
language plpgsql volatile security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = 'insufficient_privilege'; end if;
  update public.beta_access set wanted_role = nullif(left(btrim(coalesce(p_role, '')), 100), ''),
    wanted_city = nullif(left(btrim(coalesce(p_city, '')), 100), '')
    where user_id = auth.uid() and status = 'waiting';
end $$;
revoke all on function public.save_join_details(text, text) from public, anon;
grant execute on function public.save_join_details(text, text) to authenticated;

-- Waiting and declined accounts cannot agree to Job Hunter's AI, so they cannot spend AI credit:
-- hosted_claim_run and consume_free_cv_build refuse anyone who has not agreed.
-- (Same as in 20261221100000_hosted_ai.sql, with the access check added.)
create or replace function public.set_hosted_ai_agreed(p_agreed boolean) returns timestamptz
language plpgsql volatile security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  at timestamptz;
begin
  if me is null then raise exception 'not signed in' using errcode = 'insufficient_privilege'; end if;
  if p_agreed is null then raise exception 'say yes or no'; end if;
  if public.deletion_pending(me) then raise exception 'account is being deleted'; end if;
  if p_agreed and not public.beta_has_access(me) then raise exception 'account is waiting for approval'; end if;
  update public.accounts
    set hosted_ai_agreed_at = case when p_agreed then coalesce(hosted_ai_agreed_at, now()) end
    where user_id = me returning hosted_ai_agreed_at into at;
  if not found then raise exception 'account not found'; end if;
  return at;
end $$;

-- Admin: whether the signed-in user is one.
create function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.app_admins where user_id = auth.uid())
$$;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-- Admin: accounts by status, newest first, with only what is needed to decide. No CVs or letters.
create function public.admin_list_access(p_status text) returns table (
  user_id uuid, email text, name text, provider text, status text, how text, join_source text,
  wanted_role text, wanted_city text, requested_at timestamptz, decided_at timestamptz
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return query
    select b.user_id, u.email::text,
      nullif(btrim(coalesce(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', '')), ''),
      u.raw_app_meta_data->>'provider', b.status, b.how, b.join_source, b.wanted_role, b.wanted_city,
      b.requested_at, b.decided_at
    from public.beta_access b join auth.users u on u.id = b.user_id
    where b.status = p_status
    order by b.requested_at desc
    limit 500;
end $$;
revoke all on function public.admin_list_access(text) from public, anon;
grant execute on function public.admin_list_access(text) to authenticated;

-- Admin: how many accounts are in each status, and which group links they came from.
create function public.admin_access_counts() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return jsonb_build_object(
    'status', coalesce((select jsonb_object_agg(status, n) from (select status, count(*) n from public.beta_access group by status) s), '{}'),
    'sources', coalesce((select jsonb_object_agg(src, n) from (select coalesce(join_source, 'none') src, count(*) n from public.beta_access group by 1) s), '{}'),
    'approval_required', public.approval_required()
  );
end $$;
revoke all on function public.admin_access_counts() from public, anon;
grant execute on function public.admin_access_counts() to authenticated;

-- Admin: approve or decline accounts. Declining also withdraws agreement to Job Hunter's AI.
-- Returns the newly approved accounts that have not been emailed yet, so the app can tell them;
-- it then calls admin_mark_emailed.
create function public.admin_decide(p_users uuid[], p_decision text) returns table (user_id uuid, email text)
language plpgsql volatile security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if p_decision is null or p_decision not in ('approved', 'declined') then raise exception 'approve or decline'; end if;
  if coalesce(array_length(p_users, 1), 0) > 200 then raise exception 'at most 200 at a time'; end if;

  insert into public.admin_log (admin_id, action, target_user)
    select me, p_decision, b.user_id from public.beta_access b where b.user_id = any(p_users) and b.status <> p_decision;
  if p_decision = 'declined' then
    update public.accounts a set hosted_ai_agreed_at = null where a.user_id = any(p_users);
  end if;
  return query
    with changed as (
      update public.beta_access b
        set status = p_decision, decided_at = now(), decided_by = me,
            how = case when p_decision = 'approved' then 'admin' else b.how end
        where b.user_id = any(p_users) and b.status <> p_decision
        returning b.user_id, b.approval_emailed_at
    )
    select c.user_id, u.email::text from changed c join auth.users u on u.id = c.user_id
    where p_decision = 'approved' and c.approval_emailed_at is null and u.email is not null;
end $$;
revoke all on function public.admin_decide(uuid[], text) from public, anon;
grant execute on function public.admin_decide(uuid[], text) to authenticated;

create function public.admin_mark_emailed(p_users uuid[]) returns void
language plpgsql volatile security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  update public.beta_access set approval_emailed_at = now() where user_id = any(p_users) and status = 'approved';
end $$;
revoke all on function public.admin_mark_emailed(uuid[]) from public, anon;
grant execute on function public.admin_mark_emailed(uuid[]) to authenticated;

-- Daily (cron with the alert key): delete accounts still waiting, or declined, for 30 days, that
-- were never approved (how is null). They could not use Job Hunter, so they hold no CV files, and
-- deleting the login removes the rest. A declined account that was approved before is left for
-- the founder to delete, as it may have files.
create function public.purge_unapproved(p_secret text) returns integer
language plpgsql volatile security definer set search_path = public, auth as $$
declare n integer;
begin
  if not public.alert_cron_ok(p_secret) then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  delete from auth.users u using public.beta_access b
    where b.user_id = u.id and b.status in ('waiting', 'declined')
      and b.how is null and coalesce(b.decided_at, b.requested_at) < now() - interval '30 days';
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.purge_unapproved(text) from public, authenticated;
grant execute on function public.purge_unapproved(text) to anon;

-- Deleting an account also takes its email off the invite list (privacy notice, "What we keep").
create function public.forget_beta_invite() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from public.beta_invites where email = lower(btrim(old.email));
  return old;
end $$;
revoke all on function public.forget_beta_invite() from public, anon, authenticated;
create trigger forget_beta_invite after delete on auth.users
  for each row execute function public.forget_beta_invite();
