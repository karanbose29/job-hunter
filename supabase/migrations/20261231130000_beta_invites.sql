-- Beta invites from /admin: personal invites sent by email (one use each) and managed group links
-- (/join/<group>) that give a bonus at sign-up. Sign-up stays open to everyone; an invite only adds
-- the group and the bonus. Also a "No CV yet" filter for the Users tab.
--
-- Privacy: a personal invite keeps the invitee's email only to send it. It is cleared when the
-- invite is used, revoked or 30 days old (invite_purge, from the daily cron, and on every list).
-- Safe to run twice.

create table if not exists public.invite_links (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('personal', 'group')),
  -- Personal: 16 random letters and digits. Group: the group's name, so the link is /join/<group>.
  code text not null unique check (code ~ '^[a-z0-9-]{1,60}$'),
  group_label text check (group_label ~ '^[a-z0-9-]{1,60}$'),
  email text check (email is null or (kind = 'personal' and length(email) <= 254)),
  bonus_runs integer not null default 5 check (bonus_runs between 0 and 20),
  bonus_cv integer not null default 1 check (bonus_cv between 0 and 5),
  max_uses integer not null default 1 check (max_uses between 1 and 1000),
  uses integer not null default 0 check (uses >= 0),
  active boolean not null default true,
  expires_at timestamptz,
  email_status text check (email_status in ('sent', 'failed', 'not_sent')),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  check (kind = 'group' or max_uses = 1),
  check (kind = 'personal' or code = group_label)
);
create index if not exists invite_links_created_idx on public.invite_links (created_at desc);
alter table public.invite_links enable row level security;
revoke all on public.invite_links from public, anon, authenticated;

-- One invite bonus per account, ever: using a second link changes nothing.
create table if not exists public.invite_redemptions (
  user_id uuid primary key references auth.users (id) on delete cascade,
  invite_id uuid not null references public.invite_links (id) on delete cascade,
  redeemed_at timestamptz not null default now()
);
create index if not exists invite_redemptions_invite_idx on public.invite_redemptions (invite_id);
alter table public.invite_redemptions enable row level security;
revoke all on public.invite_redemptions from public, anon, authenticated;

-- Clear what is no longer needed: emails of used, revoked or expired invites, and expired personal
-- invites themselves after a further 30 days.
create or replace function public.invite_purge_now() returns void
language sql volatile security definer set search_path = public as $$
  update public.invite_links set email = null
    where email is not null and (uses > 0 or not active or expires_at < now());
  delete from public.invite_links l
    where l.kind = 'personal' and l.uses = 0 and l.expires_at < now() - interval '30 days';
$$;
revoke all on function public.invite_purge_now() from public, anon, authenticated;

create or replace function public.invite_purge(p_secret text) returns void
language plpgsql volatile security definer set search_path = public as $$
begin
  if not public.alert_cron_ok(p_secret) then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  perform public.invite_purge_now();
end $$;
revoke all on function public.invite_purge(text) from public;
grant execute on function public.invite_purge(text) to anon;

-- Use an invite for a new account: its group (if the account has none yet) and its bonus, once.
-- Only for accounts made in the last day, so an old account cannot collect a bonus later.
create or replace function public.invite_redeem_for(p_user uuid, p_code text) returns boolean
language plpgsql volatile security definer set search_path = public, auth as $$
declare l public.invite_links;
begin
  if p_user is null or p_code is null or p_code !~ '^[a-z0-9-]{1,60}$' then return false; end if;
  if exists (select 1 from public.invite_redemptions where user_id = p_user) then return false; end if;
  if not exists (select 1 from auth.users u where u.id = p_user and u.created_at > now() - interval '1 day') then return false; end if;
  select * into l from public.invite_links where code = p_code for update;
  if not found or not l.active or l.uses >= l.max_uses or (l.expires_at is not null and l.expires_at < now()) then return false; end if;
  insert into public.invite_redemptions (user_id, invite_id) values (p_user, l.id) on conflict do nothing;
  if not found then return false; end if;
  update public.invite_links set uses = uses + 1, last_used_at = now(), email = null where id = l.id;
  update public.accounts set
      hosted_ai_bonus = hosted_ai_bonus + l.bonus_runs,
      free_cv_build_bonus = free_cv_build_bonus + l.bonus_cv,
      join_source = coalesce(join_source, l.group_label)
    where user_id = p_user;
  return true;
end $$;
revoke all on function public.invite_redeem_for(uuid, text) from public, anon, authenticated;

-- Email sign-ups carry the code in their sign-up data, so the invite works even if the confirmation
-- link is opened in another browser.
create or replace function public.handle_new_user_invite() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.invite_redeem_for(new.id, lower(new.raw_user_meta_data->>'invite_code'));
  return new;
exception when others then
  return new; -- an invite problem must never stop a sign-up
end $$;
revoke all on function public.handle_new_user_invite() from public, anon, authenticated;
drop trigger if exists on_auth_user_created_invite on auth.users;
-- Triggers run in name order: this one after on_auth_user_created (which makes the accounts row) and
-- before on_auth_user_created_join_source, so an invite's group wins over a /join cookie's.
create trigger on_auth_user_created_invite after insert on auth.users
  for each row execute function public.handle_new_user_invite();

-- Google and LinkedIn sign-ups: /auth/confirm hands over the code the browser kept.
create or replace function public.redeem_invite(p_code text) returns boolean
language plpgsql volatile security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = 'insufficient_privilege'; end if;
  return public.invite_redeem_for(auth.uid(), lower(p_code));
end $$;
revoke all on function public.redeem_invite(text) from public, anon;
grant execute on function public.redeem_invite(text) to authenticated;

-- What /join/<group> needs to know: is there an active managed link for this group?
create or replace function public.invite_group_active(p_code text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.invite_links where kind = 'group' and code = lower(p_code) and active and uses < max_uses);
$$;
revoke all on function public.invite_group_active(text) from public;
grant execute on function public.invite_group_active(text) to anon, authenticated;

-- ---------- admin ----------

-- Make personal invites for up to 20 emails. Returns, per email, the code to send, or why not:
-- 'has_account' (already signed up), 'bad_email', or 'pending' (an unused invite exists: its code,
-- bonus and expiry are returned so it can be sent again, unchanged).
drop function if exists public.admin_create_invites(text[], text, integer, integer);
create function public.admin_create_invites(p_emails text[], p_group text, p_runs integer, p_cv integer)
returns table (email text, code text, status text, bonus_runs integer, bonus_cv integer, expires_at timestamptz)
language plpgsql volatile security definer set search_path = public, auth, extensions as $$
declare
  e text; g text := nullif(public.join_source_normal(regexp_replace(btrim(coalesce(p_group, '')), '\s+', '-', 'g')), ''); existing public.invite_links; c text; n integer := 0;
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if coalesce(array_length(p_emails, 1), 0) = 0 then raise exception 'add at least one email'; end if;
  if array_length(p_emails, 1) > 20 then raise exception 'at most 20 emails at a time'; end if;
  if p_runs is null or p_runs not between 0 and 20 or p_cv is null or p_cv not between 0 and 5 then raise exception 'bonus out of range'; end if;
  perform public.invite_purge_now();
  foreach e in array p_emails loop
    e := lower(btrim(e));
    if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(e) > 254 then
      email := e; code := null; status := 'bad_email'; bonus_runs := null; bonus_cv := null; expires_at := null; return next; continue;
    end if;
    if exists (select 1 from auth.users u where lower(u.email) = e) then
      email := e; code := null; status := 'has_account'; bonus_runs := null; bonus_cv := null; expires_at := null; return next; continue;
    end if;
    select * into existing from public.invite_links l
      where l.kind = 'personal' and l.email = e and l.active and l.uses = 0 and l.expires_at > now()
      order by l.created_at desc limit 1;
    if found then
      email := e; code := existing.code; status := 'pending';
      bonus_runs := existing.bonus_runs; bonus_cv := existing.bonus_cv; expires_at := existing.expires_at; return next; continue;
    end if;
    c := lower(substr(translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/=', ''), 1, 16));
    insert into public.invite_links (kind, code, group_label, email, bonus_runs, bonus_cv, max_uses, expires_at, created_by)
      values ('personal', c, g, e, p_runs, p_cv, 1, now() + interval '30 days', auth.uid());
    n := n + 1;
    email := e; code := c; status := 'new'; bonus_runs := p_runs; bonus_cv := p_cv; expires_at := now() + interval '30 days'; return next;
  end loop;
  insert into public.admin_log (admin_id, action, amount, detail)
    values (auth.uid(), 'invites', n, coalesce(g, '') || ' ' || p_runs || ' ' || p_cv);
end $$;
revoke all on function public.admin_create_invites(text[], text, integer, integer) from public, anon;
grant execute on function public.admin_create_invites(text[], text, integer, integer) to authenticated;

create or replace function public.admin_invite_sent(p_codes text[], p_status text) returns void
language plpgsql volatile security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if p_status not in ('sent', 'failed', 'not_sent') then raise exception 'unknown status'; end if;
  update public.invite_links set email_status = p_status where code = any (p_codes) and kind = 'personal';
end $$;
revoke all on function public.admin_invite_sent(text[], text) from public, anon;
grant execute on function public.admin_invite_sent(text[], text) to authenticated;

-- Create or change a group link: /join/<group>, its bonus and how many accounts may use it.
create or replace function public.admin_save_group_link(p_group text, p_runs integer, p_cv integer, p_max integer, p_active boolean)
returns void language plpgsql volatile security definer set search_path = public as $$
declare g text := nullif(public.join_source_normal(regexp_replace(btrim(coalesce(p_group, '')), '\s+', '-', 'g')), '');
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if g is null then raise exception 'name the group'; end if;
  if p_runs is null or p_runs not between 0 and 20 or p_cv is null or p_cv not between 0 and 5 then raise exception 'bonus out of range'; end if;
  if p_max is null or p_max not between 1 and 1000 then raise exception 'use limit out of range'; end if;
  if exists (select 1 from public.invite_links where code = g and kind = 'personal') then raise exception 'name taken'; end if;
  insert into public.invite_links (kind, code, group_label, bonus_runs, bonus_cv, max_uses, active, created_by)
    values ('group', g, g, p_runs, p_cv, p_max, coalesce(p_active, true), auth.uid())
    on conflict (code) do update set bonus_runs = excluded.bonus_runs, bonus_cv = excluded.bonus_cv,
      max_uses = greatest(excluded.max_uses, invite_links.uses), active = excluded.active;
  insert into public.admin_log (admin_id, action, amount, detail)
    values (auth.uid(), 'group_link', p_max, g || ' ' || p_runs || ' ' || p_cv || ' ' || case when coalesce(p_active, true) then 'on' else 'off' end);
end $$;
revoke all on function public.admin_save_group_link(text, integer, integer, integer, boolean) from public, anon;
grant execute on function public.admin_save_group_link(text, integer, integer, integer, boolean) to authenticated;

create or replace function public.admin_revoke_invite(p_id uuid) returns void
language plpgsql volatile security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  update public.invite_links set active = false, email = null where id = p_id and kind = 'personal' and uses = 0;
  if not found then raise exception 'invite not found or already used'; end if;
  insert into public.admin_log (admin_id, action, detail) values (auth.uid(), 'invite_revoke', p_id::text);
end $$;
revoke all on function public.admin_revoke_invite(uuid) from public, anon;
grant execute on function public.admin_revoke_invite(uuid) to authenticated;

-- Everything the Invites tab shows. Personal invites show the email only while it is kept.
create or replace function public.admin_list_invites() returns jsonb
language plpgsql volatile security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  perform public.invite_purge_now();
  return jsonb_build_object(
    'groups', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'code', code, 'bonus_runs', bonus_runs, 'bonus_cv', bonus_cv,
        'max_uses', max_uses, 'uses', uses, 'active', active, 'created_at', created_at, 'last_used_at', last_used_at) order by created_at desc)
      from public.invite_links where kind = 'group'), '[]'::jsonb),
    'personal', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'code', code, 'email', email, 'group', group_label,
        'bonus_runs', bonus_runs, 'bonus_cv', bonus_cv, 'state',
          case when uses > 0 then 'joined' when not active then 'revoked' when expires_at < now() then 'expired' else 'pending' end,
        'email_status', email_status, 'created_at', created_at, 'expires_at', expires_at, 'used_at', last_used_at) order by created_at desc)
      from (select * from public.invite_links where kind = 'personal' order by created_at desc limit 200) x), '[]'::jsonb));
end $$;
revoke all on function public.admin_list_invites() from public, anon;
grant execute on function public.admin_list_invites() to authenticated;

-- ---------- Users tab: "No CV yet" ----------
-- Same as in 20261231100000_admin_console.sql, with one more activity filter: no CV uploaded and
-- no profile started.
create or replace function public.admin_people(p_filter jsonb default '{}'::jsonb)
returns table (
  user_id uuid, email text, name text, provider text, join_source text, batch text,
  created_at timestamptz, last_sign_in_at timestamptz, runs_used numeric, bonus integer,
  cv_used integer, cv_bonus integer, location text, years numeric, role text, approved boolean
)
language plpgsql stable security definer set search_path = public as $$
declare
  f jsonb := coalesce(p_filter, '{}'::jsonb);
  q text := nullif(btrim(coalesce(f->>'q', '')), '');
  like_q text := '%' || replace(replace(replace(coalesce(q, ''), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  fb text := nullif(f->>'batch', ''); fs text := nullif(f->>'source', '');
  fl text := nullif(lower(btrim(coalesce(f->>'loc', ''))), ''); fe text := nullif(f->>'exp', '');
  fr text := nullif(lower(btrim(coalesce(f->>'role', ''))), ''); fa text := nullif(f->>'act', '');
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return query
    with base as (
      select a.user_id, u.email::text as email,
        nullif(btrim(coalesce(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', '')), '') as name,
        u.raw_app_meta_data->>'provider' as provider, a.join_source, a.admin_batch,
        u.created_at, u.last_sign_in_at,
        case when a.hosted_ai_period_start >= date_trunc('month', now()) then a.hosted_ai_used else 0 end as runs_used,
        a.hosted_ai_bonus, a.free_cv_builds_used, a.free_cv_build_bonus,
        nullif(btrim(p.data->>'location'), '') as location,
        case when jsonb_typeof(p.data->'years_experience') = 'number' then (p.data->>'years_experience')::numeric end as years,
        nullif(btrim(split_part(coalesce(p.preferences->>'desired_roles', ''), ',', 1)), '') as role,
        p.user_id is not null as approved
      from public.accounts a
        join auth.users u on u.id = a.user_id
        left join lateral (
          select pv.user_id, pv.data, pv.preferences from public.profile_versions pv
          where pv.user_id = a.user_id and pv.status = 'approved' order by pv.version desc limit 1
        ) p on true
      where not exists (select 1 from public.admin_bin b where b.user_id = a.user_id)
    )
    select b.user_id, b.email, b.name, b.provider, b.join_source, b.admin_batch, b.created_at, b.last_sign_in_at,
      b.runs_used, b.hosted_ai_bonus, b.free_cv_builds_used, b.free_cv_build_bonus, b.location, b.years, b.role, b.approved
    from base b
    where (q is null or b.email ilike like_q or coalesce(b.name, '') ilike like_q)
      and (fb is null or (fb = '-' and b.admin_batch is null) or b.admin_batch = fb)
      and (fs is null or (fs = '-' and b.join_source is null) or b.join_source = fs)
      and (fl is null or (fl = '-' and b.location is null) or lower(b.location) = fl)
      and (fe is null or public.admin_exp_band(b.years) = fe)
      and (fr is null or (fr = '-' and b.role is null) or lower(b.role) = fr)
      and (fa is null
        or (fa = 'recent' and b.last_sign_in_at > now() - interval '7 days')
        or (fa = 'ai' and (b.runs_used > 0 or b.free_cv_builds_used > 0))
        or (fa = 'credits' and (b.hosted_ai_bonus > 0 or b.free_cv_build_bonus > 0))
        or (fa = 'no_cv' and not exists (select 1 from public.cv_documents c where c.user_id = b.user_id)
          and not exists (select 1 from public.profile_versions v where v.user_id = b.user_id)));
end $$;
revoke all on function public.admin_people(jsonb) from public, anon, authenticated;
