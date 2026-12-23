-- Friend referrals and Job Hunter Insiders, paid in one-time top-up runs.
--
-- Top-up runs (accounts.hosted_ai_extra): extra Prepare runs on Job Hunter's AI, used only after
-- the month's own runs are spent, and kept until used. Unlike hosted_ai_bonus (which raises the
-- monthly allowance for good), they are given once. hosted_ai_extra_spent counts the top-up runs
-- used this month, so a run that fails is handed back to the pot it came from. A person holds at
-- most 100. The shared daily and monthly limits on Job Hunter's AI still apply to everyone.
--
-- Referrals: every candidate can get a personal link, /r/<code>. A friend who signs up from it and
-- then approves a profile earns 5 top-up runs for the person who invited them and 5 for themselves,
-- for up to 5 friends per person. Before paying, the friend's approved profile is compared with the
-- inviter's and with the inviter's other friends: the same email or phone refuses it, the same name
-- or mostly the same CV facts holds it for an admin to decide on /admin.
--
-- Insiders: an opt-in feedback group. Joining records the WhatsApp number and email the person gives
-- for it, and the moment they agreed to be contacted by email, phone or WhatsApp. They get 10 top-up
-- runs once, the first time their month's runs run out. Leaving deletes their row, number included;
-- accounts.insider_bonus_at stays, so leaving and joining again does not give the 10 again.
--
-- Safe to run twice.

-- ---------- accounts ----------
alter table public.accounts
  add column if not exists hosted_ai_extra numeric(6, 2) not null default 0,
  add column if not exists hosted_ai_extra_spent numeric(6, 2) not null default 0,
  add column if not exists referral_code text,
  add column if not exists insider_bonus_at timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'accounts_hosted_ai_extra_range') then
    alter table public.accounts add constraint accounts_hosted_ai_extra_range check (hosted_ai_extra between 0 and 100);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'accounts_hosted_ai_extra_spent_range') then
    alter table public.accounts add constraint accounts_hosted_ai_extra_spent_range check (hosted_ai_extra_spent >= 0);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'accounts_referral_code_format') then
    alter table public.accounts add constraint accounts_referral_code_format check (referral_code ~ '^[a-z0-9]{8}$');
  end if;
end $$;
create unique index if not exists accounts_referral_code_key on public.accounts (referral_code) where referral_code is not null;

-- Add top-up runs to one account, up to the 100 a person holds. Returns what was actually added.
create or replace function public.grant_extra_runs(p_user uuid, p_runs numeric) returns numeric
language plpgsql volatile security definer set search_path = public as $$
declare before numeric; after numeric;
begin
  select hosted_ai_extra into before from public.accounts where user_id = p_user for update;
  if not found then return 0; end if;
  after := least(100, before + greatest(0, p_runs));
  update public.accounts set hosted_ai_extra = after where user_id = p_user;
  return after - before;
end $$;
revoke all on function public.grant_extra_runs(uuid, numeric) from public, anon, authenticated;

-- ---------- Insiders ----------
create table if not exists public.insiders (
  user_id uuid primary key references auth.users (id) on delete cascade,
  -- International format, as the app writes it: +, country code, number.
  whatsapp text not null check (whatsapp ~ '^\+[1-9][0-9]{7,14}$'),
  contact_email text not null check (char_length(contact_email) between 3 and 254 and contact_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  agreed_at timestamptz not null default now(),
  -- Which wording they agreed to, so a later change of wording can ask again.
  consent_version text not null default 'v1' check (consent_version ~ '^v[0-9]{1,3}$')
);
alter table public.insiders enable row level security;
drop policy if exists insiders_read_own on public.insiders;
create policy insiders_read_own on public.insiders for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.insiders from public, anon, authenticated;
grant select on public.insiders to authenticated;
drop trigger if exists zz_refuse_while_deleting on public.insiders;
create trigger zz_refuse_while_deleting before insert or update on public.insiders
  for each row execute function public.refuse_while_deleting();

-- The Insider's 10, once, when their month's runs are spent (or already were when they joined).
-- Called with the accounts row locked. True when it gave them.
create or replace function public.insider_bonus_due(p_user uuid) returns boolean
language plpgsql volatile security definer set search_path = public as $$
begin
  if not exists (select 1 from public.insiders where user_id = p_user) then return false; end if;
  update public.accounts set insider_bonus_at = now(), hosted_ai_extra = least(100, hosted_ai_extra + 10)
    where user_id = p_user and insider_bonus_at is null;
  return found;
end $$;
revoke all on function public.insider_bonus_due(uuid) from public, anon, authenticated;

-- Join, or change the number or email. The app checks and formats them first; this checks again.
create or replace function public.join_insiders(p_whatsapp text, p_email text) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare uid uuid := auth.uid(); a public.accounts; out_now boolean := false;
begin
  if uid is null then raise exception 'not signed in' using errcode = 'insufficient_privilege'; end if;
  if public.deletion_pending(uid) then raise exception 'account is being deleted'; end if;
  insert into public.insiders (user_id, whatsapp, contact_email) values (uid, btrim(p_whatsapp), lower(btrim(p_email)))
    on conflict (user_id) do update set whatsapp = excluded.whatsapp, contact_email = excluded.contact_email;
  -- Already out of this month's runs: the 10 arrive now rather than at the next try.
  select * into a from public.accounts where user_id = uid for update;
  if a.hosted_ai_period_start >= date_trunc('month', now()) and a.hosted_ai_used >= 5 + a.hosted_ai_bonus then
    out_now := public.insider_bonus_due(uid);
  end if;
  return jsonb_build_object('bonus_now', out_now);
end $$;
revoke all on function public.join_insiders(text, text) from public, anon;
grant execute on function public.join_insiders(text, text) to authenticated;

-- Leave: the row goes, number and email with it.
create or replace function public.leave_insiders() returns boolean
language plpgsql volatile security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = 'insufficient_privilege'; end if;
  delete from public.insiders where user_id = auth.uid();
  return found;
end $$;
revoke all on function public.leave_insiders() from public, anon;
grant execute on function public.leave_insiders() to authenticated;

-- ---------- Referrals ----------
create table if not exists public.referrals (
  -- The friend who signed up from the link: one referral per account, ever.
  user_id uuid primary key references auth.users (id) on delete cascade,
  referrer_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'waiting' check (status in ('waiting', 'paid', 'held', 'refused', 'capped')),
  reason text check (reason is null or reason in ('same_contact', 'same_name', 'same_facts', 'cap', 'admin')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  check (user_id <> referrer_id)
);
create index if not exists referrals_referrer_idx on public.referrals (referrer_id, status);
alter table public.referrals enable row level security;
-- A friend can read their own row (for the export). Inviters see counts only, through my_referrals.
drop policy if exists referrals_read_own on public.referrals;
create policy referrals_read_own on public.referrals for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.referrals from public, anon, authenticated;
grant select on public.referrals to authenticated;
drop trigger if exists zz_refuse_while_deleting on public.referrals;
create trigger zz_refuse_while_deleting before insert or update on public.referrals
  for each row execute function public.refuse_while_deleting();

-- Most friends a person is paid for, and the runs each side gets.
create or replace function public.referral_terms() returns jsonb
language sql immutable as $$ select jsonb_build_object('cap', 5, 'runs', 5) $$;

-- The candidate's own link code, made the first time they ask for it.
create or replace function public.my_referral_code() returns text
language plpgsql volatile security definer set search_path = public as $$
declare uid uuid := auth.uid(); c text;
begin
  if uid is null then raise exception 'not signed in' using errcode = 'insufficient_privilege'; end if;
  select referral_code into c from public.accounts where user_id = uid;
  if c is not null then return c; end if;
  if public.deletion_pending(uid) then raise exception 'account is being deleted'; end if;
  for i in 1..10 loop
    c := lower(substr(translate(encode(extensions.gen_random_bytes(12), 'base64'), '+/=', ''), 1, 8));
    if c ~ '^[a-z0-9]{8}$' and not exists (select 1 from public.accounts where referral_code = c) then
      update public.accounts set referral_code = c where user_id = uid and referral_code is null;
      select referral_code into c from public.accounts where user_id = uid;
      return c;
    end if;
  end loop;
  raise exception 'could not make a link code';
end $$;
revoke all on function public.my_referral_code() from public, anon;
grant execute on function public.my_referral_code() to authenticated;

-- What the Account page shows the inviter: counts only, never who.
create or replace function public.my_referrals() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'paid', count(*) filter (where status = 'paid'),
    'waiting', count(*) filter (where status = 'waiting'),
    'checking', count(*) filter (where status = 'held'),
    'cap', (public.referral_terms()->>'cap')::int,
    'runs', (public.referral_terms()->>'runs')::int)
  from public.referrals where referrer_id = auth.uid();
$$;
revoke all on function public.my_referrals() from public, anon;
grant execute on function public.my_referrals() to authenticated;

-- Record who invited a new account. Only for accounts made in the last day, once.
create or replace function public.referral_link_for(p_user uuid, p_code text) returns boolean
language plpgsql volatile security definer set search_path = public, auth as $$
declare inviter uuid;
begin
  if p_user is null or p_code is null or p_code !~ '^[a-z0-9]{8}$' then return false; end if;
  if exists (select 1 from public.referrals where user_id = p_user) then return false; end if;
  if not exists (select 1 from auth.users u where u.id = p_user and u.created_at > now() - interval '1 day') then return false; end if;
  select user_id into inviter from public.accounts where referral_code = p_code;
  if inviter is null or inviter = p_user or public.deletion_pending(inviter) then return false; end if;
  insert into public.referrals (user_id, referrer_id) values (p_user, inviter) on conflict do nothing;
  return found;
end $$;
revoke all on function public.referral_link_for(uuid, text) from public, anon, authenticated;

-- Email sign-ups carry the code in their sign-up data.
create or replace function public.handle_new_user_referral() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.referral_link_for(new.id, lower(new.raw_user_meta_data->>'referral_code'));
  return new;
exception when others then
  return new; -- a referral problem must never stop a sign-up
end $$;
revoke all on function public.handle_new_user_referral() from public, anon, authenticated;
drop trigger if exists on_auth_user_created_referral on auth.users;
-- After on_auth_user_created, which makes the accounts row.
create trigger on_auth_user_created_referral after insert on auth.users
  for each row execute function public.handle_new_user_referral();

-- Google and LinkedIn sign-ups: /auth/confirm hands over the code the browser kept.
create or replace function public.claim_referral(p_code text) returns boolean
language plpgsql volatile security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = 'insufficient_privilege'; end if;
  return public.referral_link_for(auth.uid(), lower(p_code));
end $$;
revoke all on function public.claim_referral(text) from public, anon;
grant execute on function public.claim_referral(text) to authenticated;

-- How a profile is compared: lower case letters and digits only.
create or replace function public.referral_norm(p text) returns text
language sql immutable as $$ select regexp_replace(lower(coalesce(p, '')), '[^a-z0-9]', '', 'g') $$;

-- The last 10 digits of a phone number, or '' when it has fewer.
create or replace function public.referral_phone(p text) returns text
language sql immutable as $$
  select case when length(d) >= 10 then right(d, 10) else '' end from (select regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g') as d) x
$$;

-- Why two profiles look like the same person: 'same_contact', 'same_name', 'same_facts', or null.
create or replace function public.referral_same_person(a jsonb, b jsonb) returns text
language plpgsql immutable as $$
declare fa text[]; fb text[]; shared int; smaller int;
begin
  if a is null or b is null then return null; end if;
  if (public.referral_norm(a->>'email') <> '' and public.referral_norm(a->>'email') = public.referral_norm(b->>'email'))
     or (public.referral_phone(a->>'phone') <> '' and public.referral_phone(a->>'phone') = public.referral_phone(b->>'phone')) then
    return 'same_contact';
  end if;
  if length(public.referral_norm(a->>'full_name')) >= 3 and public.referral_norm(a->>'full_name') = public.referral_norm(b->>'full_name') then
    return 'same_name';
  end if;
  -- CV facts of 12 or more letters and digits, compared whole.
  select coalesce(array_agg(distinct n), '{}') into fa from (
    select public.referral_norm(f->>'text') as n from jsonb_array_elements(coalesce(a->'facts', '[]'::jsonb)) f) x where length(n) >= 12;
  select coalesce(array_agg(distinct n), '{}') into fb from (
    select public.referral_norm(f->>'text') as n from jsonb_array_elements(coalesce(b->'facts', '[]'::jsonb)) f) x where length(n) >= 12;
  smaller := least(cardinality(fa), cardinality(fb));
  if smaller >= 2 then
    select count(*) into shared from unnest(fa) n where n = any(fb);
    if shared * 2 >= smaller then return 'same_facts'; end if;
  end if;
  return null;
end $$;

-- Pay both sides of a referral: 5 top-up runs each, and the row marked paid.
create or replace function public.referral_pay(p_friend uuid) returns void
language plpgsql volatile security definer set search_path = public as $$
declare r public.referrals; runs int := (public.referral_terms()->>'runs')::int;
begin
  select * into r from public.referrals where user_id = p_friend for update;
  if not found then return; end if;
  update public.referrals set status = 'paid', reason = null, decided_at = now() where user_id = p_friend;
  perform public.grant_extra_runs(r.referrer_id, runs);
  perform public.grant_extra_runs(p_friend, runs);
end $$;
revoke all on function public.referral_pay(uuid) from public, anon, authenticated;

-- Decide a waiting referral when the friend approves a profile.
create or replace function public.referral_settle(p_friend uuid) returns text
language plpgsql volatile security definer set search_path = public as $$
declare r public.referrals; mine jsonb; worst int;
begin
  select * into r from public.referrals where user_id = p_friend and status = 'waiting' for update;
  if not found then return null; end if;
  -- One referral settles at a time per inviter, so the cap holds when two friends approve together.
  perform pg_advisory_xact_lock(hashtext('referral:' || r.referrer_id::text));
  if (select count(*) from public.referrals where referrer_id = r.referrer_id and status = 'paid') >= (public.referral_terms()->>'cap')::int then
    update public.referrals set status = 'capped', reason = 'cap', decided_at = now() where user_id = p_friend;
    return 'capped';
  end if;
  select data into mine from public.profile_versions where user_id = p_friend and status = 'approved' order by version desc limit 1;
  -- Compare with every profile of the inviter's (drafts too), and with the approved profiles of the
  -- inviter's other friends, keeping the strongest sign: 3 same contact, 2 same name, 1 same facts.
  select max(case w when 'same_contact' then 3 when 'same_name' then 2 when 'same_facts' then 1 end) into worst
  from (
    select public.referral_same_person(mine, d) as w from (
      select pv.data as d from public.profile_versions pv where pv.user_id = r.referrer_id
      union all
      select pv.data from public.referrals o join public.profile_versions pv on pv.user_id = o.user_id
        where o.referrer_id = r.referrer_id and o.user_id <> p_friend and o.status in ('paid', 'held') and pv.status = 'approved'
    ) x
  ) y;
  if worst = 3 then
    update public.referrals set status = 'refused', reason = 'same_contact', decided_at = now() where user_id = p_friend;
    return 'refused';
  elsif worst in (1, 2) then
    update public.referrals set status = 'held', reason = case worst when 2 then 'same_name' else 'same_facts' end where user_id = p_friend;
    return 'held';
  end if;
  perform public.referral_pay(p_friend);
  return 'paid';
end $$;
revoke all on function public.referral_settle(uuid) from public, anon, authenticated;

-- A friend's first approved profile settles their referral. Never stops the approval.
create or replace function public.referral_on_approve() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'approved' and old.status = 'draft' then
    perform public.referral_settle(new.user_id);
  end if;
  return new;
exception when others then
  return new;
end $$;
revoke all on function public.referral_on_approve() from public, anon, authenticated;
drop trigger if exists referral_on_approve on public.profile_versions;
create trigger referral_on_approve after update of status on public.profile_versions
  for each row execute function public.referral_on_approve();

-- ---------- Spending a run: the month's own runs first, then top-up runs ----------
-- Same as in 20261230100000_hosted_provider.sql, except: when the month's runs are spent, an
-- Insider gets their 10 (once), and a claim is taken from top-up runs when there are enough.
create or replace function public.hosted_claim_run(p_secret text, p_user uuid, p_cost numeric default 1) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  base_cap constant integer := 5;
  base_calls constant integer := 20;
  day_cap constant integer := 100;
  month_cap constant integer := 1500;
  this_month timestamptz := date_trunc('month', now());
  today date := current_date;
  a public.accounts;
  cap integer;
  calls_cap integer;
  why text;
  engine jsonb;
  from_extra boolean := false;
begin
  if not public.alert_cron_ok(p_secret) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if p_cost is null or p_cost not in (0.25, 1) then raise exception 'unknown run cost'; end if;
  -- One claim at a time, so the shared limits cannot be passed by calls arriving together.
  perform pg_advisory_xact_lock(hashtext('hosted_ai'));
  select * into a from public.accounts where user_id = p_user for update;
  if a.user_id is null then raise exception 'account not found'; end if;
  if public.deletion_pending(p_user) then raise exception 'account is being deleted'; end if;
  cap := base_cap + a.hosted_ai_bonus;
  calls_cap := base_calls + 4 * a.hosted_ai_bonus;
  engine := public.hosted_engine();

  if a.hosted_ai_period_start < this_month then
    update public.accounts set hosted_ai_used = 0, hosted_ai_calls = 0, hosted_ai_extra_spent = 0, hosted_ai_period_start = this_month
      where user_id = p_user returning * into a;
  end if;

  if a.hosted_ai_agreed_at is null or not (engine->>'provider' = any(a.hosted_ai_agreed_providers)) then why := 'consent';
  elsif public.hosted_ai_paused() then why := 'paused';
  else
    if a.hosted_ai_used + p_cost > cap or a.hosted_ai_calls >= calls_cap then
      if public.insider_bonus_due(p_user) then
        select * into a from public.accounts where user_id = p_user;
      end if;
      if a.hosted_ai_extra >= p_cost then from_extra := true; else why := 'month'; end if;
    end if;
    if why is null and (coalesce((select calls from public.hosted_ai_days where day = today), 0) >= day_cap
       or coalesce((select sum(calls) from public.hosted_ai_days where day >= this_month::date), 0) >= month_cap) then why := 'busy';
    end if;
  end if;
  if why is not null then
    return jsonb_build_object('ok', false, 'reason', why, 'runs', a.hosted_ai_used, 'cap', cap, 'period_start', a.hosted_ai_period_start, 'extra', a.hosted_ai_extra);
  end if;

  insert into public.hosted_ai_days as d (day, calls) values (today, 1)
    on conflict (day) do update set calls = d.calls + 1;
  if from_extra then
    update public.accounts set hosted_ai_extra = hosted_ai_extra - p_cost, hosted_ai_extra_spent = hosted_ai_extra_spent + p_cost,
        hosted_ai_calls = hosted_ai_calls + 1
      where user_id = p_user returning * into a;
  else
    update public.accounts set hosted_ai_used = hosted_ai_used + p_cost, hosted_ai_calls = hosted_ai_calls + 1
      where user_id = p_user returning * into a;
  end if;
  return jsonb_build_object('ok', true, 'runs', a.hosted_ai_used, 'cap', cap, 'period_start', a.hosted_ai_period_start,
    'extra', a.hosted_ai_extra, 'provider', engine->>'provider', 'model', engine->>'model');
end $$;

-- Hand back a run that failed: to top-up runs if this month's last claims came from there.
-- Same as in 20261221100000_hosted_ai.sql otherwise.
create or replace function public.hosted_release_run(p_secret text, p_user uuid, p_period_start timestamptz, p_cost numeric default 1) returns boolean
language plpgsql volatile security definer set search_path = public as $$
begin
  if not public.alert_cron_ok(p_secret) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if p_cost is null or p_cost not in (0.25, 1) then raise exception 'unknown run cost'; end if;
  if public.deletion_pending(p_user) then return false; end if;
  update public.accounts set
      hosted_ai_extra = case when hosted_ai_extra_spent >= p_cost then least(100, hosted_ai_extra + p_cost) else hosted_ai_extra end,
      hosted_ai_extra_spent = case when hosted_ai_extra_spent >= p_cost then hosted_ai_extra_spent - p_cost else hosted_ai_extra_spent end,
      hosted_ai_used = case when hosted_ai_extra_spent >= p_cost then hosted_ai_used else greatest(0, hosted_ai_used - p_cost) end
    where user_id = p_user and hosted_ai_period_start = p_period_start and (hosted_ai_used > 0 or hosted_ai_extra_spent >= p_cost);
  return found;
end $$;
revoke all on function public.hosted_release_run(text, uuid, timestamptz, numeric) from public, authenticated;
grant execute on function public.hosted_release_run(text, uuid, timestamptz, numeric) to anon;

-- ---------- /admin ----------
create or replace function public.admin_list_insiders() returns jsonb
language plpgsql stable security definer set search_path = public, auth as $$
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'user_id', i.user_id, 'account_email', u.email, 'contact_email', i.contact_email, 'whatsapp', i.whatsapp,
      'agreed_at', i.agreed_at, 'bonus_at', a.insider_bonus_at, 'extra', a.hosted_ai_extra,
      'runs_used', case when a.hosted_ai_period_start >= date_trunc('month', now()) then a.hosted_ai_used else 0 end
    ) order by i.agreed_at desc)
    from public.insiders i join auth.users u on u.id = i.user_id join public.accounts a on a.user_id = i.user_id
    where not a.is_test
  ), '[]'::jsonb);
end $$;
revoke all on function public.admin_list_insiders() from public, anon;
grant execute on function public.admin_list_insiders() to authenticated;

create or replace function public.admin_list_referrals() returns jsonb
language plpgsql stable security definer set search_path = public, auth as $$
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return jsonb_build_object(
    'counts', (select jsonb_object_agg(status, n) from (select status, count(*) n from public.referrals group by status) c),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'friend_id', r.user_id, 'friend_email', fu.email, 'referrer_id', r.referrer_id, 'referrer_email', ru.email,
        'status', r.status, 'reason', r.reason, 'created_at', r.created_at, 'decided_at', r.decided_at
      ) order by (r.status = 'held') desc, r.created_at desc)
      from (select * from public.referrals order by (status = 'held') desc, created_at desc limit 200) r
        join auth.users fu on fu.id = r.user_id join auth.users ru on ru.id = r.referrer_id
    ), '[]'::jsonb));
end $$;
revoke all on function public.admin_list_referrals() from public, anon;
grant execute on function public.admin_list_referrals() to authenticated;

-- Pay or refuse a referral held for checking. Paying still respects the 5-friend cap.
create or replace function public.admin_decide_referral(p_friend uuid, p_pay boolean) returns text
language plpgsql volatile security definer set search_path = public as $$
declare r public.referrals; result text;
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  select * into r from public.referrals where user_id = p_friend for update;
  if not found then raise exception 'referral not found'; end if;
  if r.status <> 'held' then raise exception 'only a referral being checked can be decided'; end if;
  perform pg_advisory_xact_lock(hashtext('referral:' || r.referrer_id::text));
  if not p_pay then
    update public.referrals set status = 'refused', reason = 'admin', decided_at = now() where user_id = p_friend;
    result := 'refused';
  elsif (select count(*) from public.referrals where referrer_id = r.referrer_id and status = 'paid') >= (public.referral_terms()->>'cap')::int then
    update public.referrals set status = 'capped', reason = 'cap', decided_at = now() where user_id = p_friend;
    result := 'capped';
  else
    perform public.referral_pay(p_friend);
    result := 'paid';
  end if;
  insert into public.admin_log (admin_id, action, target_user, amount, detail)
    values (auth.uid(), 'referral_' || result, p_friend, case when result = 'paid' then (public.referral_terms()->>'runs')::int end, null);
  return result;
end $$;
revoke all on function public.admin_decide_referral(uuid, boolean) from public, anon;
grant execute on function public.admin_decide_referral(uuid, boolean) to authenticated;
