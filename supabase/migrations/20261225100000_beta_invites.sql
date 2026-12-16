-- Invite-only sign-up for the controlled beta.
--
-- While beta_settings.invite_only is on, a new account is created only if its email is on
-- beta_invites, or the person signing up with email and password gives a beta_codes code that
-- still has uses left. Google and LinkedIn sign-ups cannot carry a code, so they need an invited
-- email. People who already have an account sign in as before: the check runs only when an
-- account is created.
--
-- The check is Supabase Auth's "before user created" hook, so it covers every way in, not only
-- the app's sign-up form. Locally it is switched on in supabase/config.jsonc; on the hosted
-- project it is switched on in Authentication → Hooks.
--
-- Off by default. Turn it on or off in the SQL editor:
--   update public.beta_settings set invite_only = true;
-- Invite a wave:
--   insert into public.beta_invites (email, wave) values ('someone@example.com', 'wave-1');
--   insert into public.beta_codes (code, wave, max_uses) values ('WAVE1-GROUP', 'wave-1', 25);
--
-- No access through the API; only the hook and the SQL editor read these tables.

create table public.beta_settings (
  id boolean primary key default true check (id),
  invite_only boolean not null default false,
  updated_at timestamptz not null default now()
);
insert into public.beta_settings (id) values (true) on conflict do nothing;

-- Emails invited to the beta. Kept until the person joins or asks to be removed (privacy notice).
create table public.beta_invites (
  email text primary key check (email = lower(btrim(email)) and email like '%_@_%'),
  wave text,
  note text,
  created_at timestamptz not null default now(),
  joined_at timestamptz
);

-- Codes to share with a group. Each account created with one uses it up once.
create table public.beta_codes (
  code text primary key check (code = upper(btrim(code)) and length(code) between 4 and 40),
  wave text,
  max_uses integer not null default 25 check (max_uses > 0),
  uses integer not null default 0 check (uses >= 0),
  expires_at timestamptz,
  created_at timestamptz not null default now()
);

create trigger beta_settings_touch before update on public.beta_settings for each row execute function public.touch_updated_at();

alter table public.beta_settings enable row level security;
alter table public.beta_invites enable row level security;
alter table public.beta_codes enable row level security;
revoke all on public.beta_settings, public.beta_invites, public.beta_codes from public, anon, authenticated;

-- The hook. Supabase Auth calls it as supabase_auth_admin with the new user's details, before the
-- account exists. Returns {} to allow, or an error whose message the person sees.
create or replace function public.before_user_created(event jsonb) returns jsonb
language plpgsql set search_path = public as $$
declare
  em text := lower(btrim(coalesce(event->'user'->>'email', '')));
  cd text := upper(btrim(coalesce(event->'user'->'user_metadata'->>'invite_code', '')));
begin
  if not coalesce((select invite_only from public.beta_settings where id), false) then
    return '{}'::jsonb;
  end if;
  if em <> '' then
    update public.beta_invites set joined_at = coalesce(joined_at, now()) where email = em;
    if found then return '{}'::jsonb; end if;
  end if;
  if cd <> '' then
    update public.beta_codes set uses = uses + 1
      where code = cd and uses < max_uses and (expires_at is null or expires_at > now());
    if found then return '{}'::jsonb; end if;
    return jsonb_build_object('error', jsonb_build_object('http_code', 403,
      'message', 'That invite code is not valid, has expired or has been used up. Check it, or email hello@job-hunter.tech for a new one.'));
  end if;
  return jsonb_build_object('error', jsonb_build_object('http_code', 403,
    'message', 'Job Hunter is invite-only for now. Create your account with your invite code, or email hello@job-hunter.tech to ask for one.'));
end $$;

grant usage on schema public to supabase_auth_admin;
grant execute on function public.before_user_created(jsonb) to supabase_auth_admin;
revoke execute on function public.before_user_created(jsonb) from public, anon, authenticated;
grant select on public.beta_settings to supabase_auth_admin;
grant select, update on public.beta_invites, public.beta_codes to supabase_auth_admin;
-- supabase_auth_admin is subject to row level security, so it needs its own policies.
create policy auth_admin_read on public.beta_settings for select to supabase_auth_admin using (true);
create policy auth_admin_use on public.beta_invites for all to supabase_auth_admin using (true) with check (true);
create policy auth_admin_use on public.beta_codes for all to supabase_auth_admin using (true) with check (true);

-- Deleting an account also takes its email off the invite list (privacy notice, "What we keep").
create or replace function public.forget_beta_invite() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from public.beta_invites where email = lower(btrim(old.email));
  return old;
end $$;
revoke all on function public.forget_beta_invite() from public, anon, authenticated;
create trigger forget_beta_invite after delete on auth.users
  for each row execute function public.forget_beta_invite();

-- Whether sign-up needs an invite, for the sign-in page to show the invite code field.
create or replace function public.invite_only() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select invite_only from public.beta_settings where id), false)
$$;
revoke all on function public.invite_only() from public;
grant execute on function public.invite_only() to anon, authenticated;
