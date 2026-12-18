-- Ask Job Hunter: one assistant behind an in-app messenger and a Telegram bot (WhatsApp later).
--
--   * user_messaging_links: a candidate's chat on a messaging app, linked with a one-time code.
--   * assistant_messages: what the candidate asked and what Job Hunter answered, on any channel.
--
-- The server has no service-role key. The Telegram webhook has no signed-in user, so it reaches the
-- database through the functions below that start with bot_, gated like the alert cron: the
-- CRON_SECRET checked against alert_cron_keys (alert_cron_ok). Each one also needs a linked chat, so
-- a candidate who never linked one is never read through them.
--
-- Additive and safe to run twice. The live app reads none of this before its code is merged.

-- ---------- tables ----------

create table if not exists public.user_messaging_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  provider text not null check (provider in ('telegram', 'whatsapp')),
  -- The chat on the provider, set once the candidate sends /start with their code.
  external_chat_id text check (length(external_chat_id) between 1 and 64),
  -- SHA-256 (hex) of the one-time code in the deep link. The code itself is never stored.
  link_token text check (length(link_token) = 64),
  link_expires_at timestamptz,
  daily_brief_enabled boolean not null default false,
  -- The India date of the last daily briefing sent, so a repeated cron run never sends twice.
  last_brief_on date,
  connected_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, provider),
  unique (provider, external_chat_id)
);
create unique index if not exists user_messaging_links_token on public.user_messaging_links (link_token) where link_token is not null;

create table if not exists public.assistant_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  channel text not null check (channel in ('web', 'telegram', 'whatsapp')),
  role text not null check (role in ('user', 'assistant')),
  body_text text not null check (length(body_text) between 1 and 4000),
  structured_cards jsonb not null default '[]'::jsonb check (jsonb_typeof(structured_cards) = 'array' and pg_column_size(structured_cards) <= 20000),
  -- Which rule answered ('brief', 'stalled', 'watchlist', 'jobs_at', 'contacts_at', 'help'), 'ai', or
  -- 'none' when nothing could. A label only, never the candidate's words.
  intent_matched text check (intent_matched ~ '^[a-z_]{1,40}$'),
  created_at timestamptz not null default now()
);
create index if not exists assistant_messages_recent on public.assistant_messages (user_id, created_at desc);

alter table public.user_messaging_links enable row level security;
alter table public.assistant_messages enable row level security;
drop policy if exists user_messaging_links_own on public.user_messaging_links;
create policy user_messaging_links_own on public.user_messaging_links for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists assistant_messages_own on public.assistant_messages;
create policy assistant_messages_own on public.assistant_messages for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- A candidate reads and removes their own link and changes only the briefing switch. Codes and chat
-- ids are written by the functions below, so no one can point their account at someone else's chat.
revoke all on public.user_messaging_links, public.assistant_messages from anon, authenticated;
grant select, delete on public.user_messaging_links to authenticated;
grant update (daily_brief_enabled, updated_at) on public.user_messaging_links to authenticated;
grant select, insert, delete on public.assistant_messages to authenticated;

-- Messages older than 90 days are cleared as new ones arrive; at most 300 a day per candidate.
create or replace function public.assistant_message_limits() returns trigger
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform pg_advisory_xact_lock(hashtext('assistant_messages:' || new.user_id::text));
  select count(*) into n from public.assistant_messages where user_id = new.user_id and created_at >= now() - interval '1 day';
  if n >= 300 then raise exception 'message limit reached'; end if;
  delete from public.assistant_messages where user_id = new.user_id and created_at < now() - interval '90 days';
  return new;
end $$;
drop trigger if exists assistant_messages_limits on public.assistant_messages;
create trigger assistant_messages_limits before insert on public.assistant_messages
  for each row execute function public.assistant_message_limits();

drop trigger if exists zz_refuse_while_deleting on public.assistant_messages;
create trigger zz_refuse_while_deleting before insert or update on public.assistant_messages
  for each row execute function public.refuse_while_deleting();
drop trigger if exists zz_refuse_while_deleting on public.user_messaging_links;
create trigger zz_refuse_while_deleting before insert or update on public.user_messaging_links
  for each row execute function public.refuse_while_deleting();

-- Calls on Job Hunter's AI can now be for the assistant too (/admin's AI use).
alter table public.hosted_ai_calls drop constraint if exists hosted_ai_calls_kind_check;
alter table public.hosted_ai_calls add constraint hosted_ai_calls_kind_check
  check (kind in ('prepare', 'adapt', 'cv_build', 'cv_improve', 'test', 'assistant'));

-- ---------- what the assistant reads (internal) ----------

-- Everything the assistant's rules need, in one read: open applications with the counts the
-- dashboard's suggestions use, tasks due, the watchlist and new roles there, and choices about
-- suggestions. Titles, companies and dates only: no CVs, notes or messages.
create or replace function public.assistant_snapshot(p_user uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  with prof as (
    select id from public.profile_versions where user_id = p_user and status = 'approved' order by version desc limit 1
  ), apps as (
    select a.id, a.stage, a.stage_changed_at, a.follow_up_from, a.next_action, a.next_action_due, a.interview_at,
      a.awaiting_confirmation, a.updated_at, j.id as job_id, j.title, j.company
    from public.applications a join public.jobs j on j.id = a.job_id
    where a.user_id = p_user and a.stage in ('saved', 'preparing', 'applied', 'interviewing')
    order by a.updated_at desc limit 200
  ), watch as (
    select company_name, company_normalized from public.company_watchlist where user_id = p_user limit 50
  )
  select jsonb_build_object(
    'today', ((now() at time zone 'Asia/Kolkata')::date)::text,
    'apps', coalesce((select jsonb_agg(jsonb_build_object(
      'id', x.id, 'stage', x.stage, 'stage_changed_at', x.stage_changed_at, 'follow_up_from', x.follow_up_from,
      'next_action', x.next_action, 'next_action_due', x.next_action_due, 'interview_at', x.interview_at,
      'awaiting_confirmation', x.awaiting_confirmation,
      'job', jsonb_build_object('id', x.job_id, 'title', x.title, 'company', x.company),
      'follow_ups', (select count(*) from public.application_events e where e.user_id = p_user and e.application_id = x.id and e.kind = 'followed_up' and e.created_at >= x.stage_changed_at),
      'contacts', (select count(*) from public.application_contacts c where c.user_id = p_user and c.application_id = x.id),
      'drafts', (select count(*) from public.document_versions d where d.user_id = p_user and d.job_id = x.job_id and d.status = 'draft'),
      'approved', (select count(*) from public.document_versions d where d.user_id = p_user and d.job_id = x.job_id and d.status = 'approved')
    ) order by x.updated_at desc) from apps x), '[]'::jsonb),
    'stage_counts', coalesce((select jsonb_object_agg(stage, n) from (
      select stage, count(*) as n from public.applications where user_id = p_user group by stage) s), '{}'::jsonb),
    'tasks', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'due_on', t.due_on,
        'job', case when j.id is null then null else jsonb_build_object('id', j.id, 'title', j.title, 'company', j.company) end) order by t.due_on, t.id)
      from public.tasks t left join public.applications a on a.id = t.application_id left join public.jobs j on j.id = a.job_id
      where t.user_id = p_user and t.done_at is null and t.due_on <= (now() at time zone 'Asia/Kolkata')::date), '[]'::jsonb),
    'watchlist', coalesce((select jsonb_agg(company_name order by company_name) from watch), '[]'::jsonb),
    'watch_roles', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'title', f.title, 'company', f.company, 'match', f.match, 'first_seen_at', f.first_seen_at) order by f.first_seen_at desc)
      from (select * from public.found_jobs f
        where f.user_id = p_user and f.dismissed_at is null and f.gone_at is null and f.saved_job_id is null
          and f.match_profile_version = (select id from prof) and f.match_level in ('meets', 'partly')
          and f.first_seen_at >= now() - interval '7 days'
          and public.company_key(f.company) in (select company_normalized from watch)
        order by f.first_seen_at desc limit 30) f), '[]'::jsonb),
    'remembered', coalesce((select jsonb_agg(jsonb_build_object('action_key', r.action_key, 'status', r.status, 'snooze_until', r.snooze_until))
      from public.assistant_actions r where r.user_id = p_user and (r.status <> 'snoozed' or r.snooze_until > now())), '[]'::jsonb)
  );
$$;
revoke all on function public.assistant_snapshot(uuid) from public, anon, authenticated;

-- What the candidate has at one employer: people they know there, their own applications, and open
-- postings. p_key is the employer's company_key (the app also tries the "<key> india" spelling).
create or replace function public.assistant_company(p_user uuid, p_key text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'watched', exists (select 1 from public.company_watchlist w where w.user_id = p_user and w.company_normalized in (p_key, p_key || ' india')),
    'contacts', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'title', c.title, 'company', c.company,
        'how_we_know', left(c.how_we_know, 120), 'strength', c.relationship_strength) order by c.relationship_strength desc, c.name)
      from (select * from public.contacts c where c.user_id = p_user and c.company_normalized in (p_key, p_key || ' india')
        order by c.relationship_strength desc, c.name limit 10) c), '[]'::jsonb),
    'applications', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'stage', a.stage, 'job', jsonb_build_object('id', j.id, 'title', j.title, 'company', j.company))
        order by a.updated_at desc)
      from (select * from public.applications a where a.user_id = p_user order by a.updated_at desc limit 500) a
      join public.jobs j on j.id = a.job_id
      where public.company_key(j.company) in (p_key, p_key || ' india')), '[]'::jsonb),
    'postings', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'title', f.title, 'company', f.company, 'url', f.url, 'level', f.match_level) order by f.first_seen_at desc)
      from (select * from public.found_jobs f where f.user_id = p_user and f.dismissed_at is null and f.gone_at is null and f.saved_job_id is null
          and public.company_key(f.company) in (p_key, p_key || ' india')
        order by f.first_seen_at desc limit 10) f), '[]'::jsonb)
  )
  where length(coalesce(p_key, '')) between 1 and 200;
$$;
revoke all on function public.assistant_company(uuid, text) from public, anon, authenticated;

-- ---------- the signed-in candidate (web) ----------

create or replace function public.my_assistant_snapshot() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return public.assistant_snapshot(auth.uid());
end $$;
revoke all on function public.my_assistant_snapshot() from public, anon;
grant execute on function public.my_assistant_snapshot() to authenticated;

create or replace function public.my_assistant_company(p_key text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return public.assistant_company(auth.uid(), p_key);
end $$;
revoke all on function public.my_assistant_company(text) from public, anon;
grant execute on function public.my_assistant_company(text) to authenticated;

-- A new one-time code for linking a chat, valid for 15 minutes. Returns the code; only its hash is kept.
-- Telegram only for now.
create or replace function public.messaging_new_link(p_provider text) returns text
language plpgsql volatile security definer set search_path = public as $$
declare code text := encode(extensions.gen_random_bytes(16), 'hex');
begin
  if auth.uid() is null then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if p_provider is distinct from 'telegram' then raise exception 'unknown provider'; end if;
  insert into public.user_messaging_links as l (user_id, provider, link_token, link_expires_at)
    values (auth.uid(), p_provider, encode(extensions.digest(code, 'sha256'), 'hex'), now() + interval '15 minutes')
    on conflict (user_id, provider) do update set link_token = excluded.link_token, link_expires_at = excluded.link_expires_at, updated_at = now();
  return code;
end $$;
revoke all on function public.messaging_new_link(text) from public, anon;
grant execute on function public.messaging_new_link(text) to authenticated;

-- ---------- the bot (no signed-in user; CRON_SECRET) ----------

-- The candidate a chat belongs to, or null when it is not linked.
create or replace function public.bot_chat_user(p_secret text, p_provider text, p_chat_id text) returns uuid
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.alert_cron_ok(p_secret) then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return (select user_id from public.user_messaging_links where provider = p_provider and external_chat_id = p_chat_id
    and not public.deletion_pending(user_id));
end $$;

-- /start <code>: link the chat to the account that made the code. 'linked', 'expired' or 'invalid'.
-- A chat linked to another account before moves to this one: whoever holds the chat proved both.
create or replace function public.bot_link_chat(p_secret text, p_provider text, p_code text, p_chat_id text) returns text
language plpgsql volatile security definer set search_path = public as $$
declare l public.user_messaging_links;
begin
  if not public.alert_cron_ok(p_secret) then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if p_code !~ '^[0-9a-f]{32}$' or length(coalesce(p_chat_id, '')) not between 1 and 64 then return 'invalid'; end if;
  select * into l from public.user_messaging_links
    where provider = p_provider and link_token = encode(extensions.digest(p_code, 'sha256'), 'hex') for update;
  if l.id is null then return 'invalid'; end if;
  if l.link_expires_at is null or l.link_expires_at < now() then
    update public.user_messaging_links set link_token = null, link_expires_at = null, updated_at = now() where id = l.id;
    return 'expired';
  end if;
  if public.deletion_pending(l.user_id) then return 'invalid'; end if;
  update public.user_messaging_links set external_chat_id = null, connected_at = null, updated_at = now()
    where provider = p_provider and external_chat_id = p_chat_id and id <> l.id;
  update public.user_messaging_links set external_chat_id = p_chat_id, connected_at = now(), link_token = null, link_expires_at = null, updated_at = now()
    where id = l.id;
  return 'linked';
end $$;

-- /stop: forget the chat. True when it was linked.
create or replace function public.bot_unlink_chat(p_secret text, p_provider text, p_chat_id text) returns boolean
language plpgsql volatile security definer set search_path = public as $$
declare n int;
begin
  if not public.alert_cron_ok(p_secret) then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  delete from public.user_messaging_links where provider = p_provider and external_chat_id = p_chat_id;
  get diagnostics n = row_count;
  return n > 0;
end $$;

-- Whether this candidate has a linked chat: the bot reads and writes nothing for anyone else.
create or replace function public.bot_linked(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.user_messaging_links where user_id = p_user and external_chat_id is not null)
    and not public.deletion_pending(p_user);
$$;
revoke all on function public.bot_linked(uuid) from public, anon, authenticated;

create or replace function public.bot_assistant_snapshot(p_secret text, p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.alert_cron_ok(p_secret) or not public.bot_linked(p_user) then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return public.assistant_snapshot(p_user);
end $$;

create or replace function public.bot_assistant_company(p_secret text, p_user uuid, p_key text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.alert_cron_ok(p_secret) or not public.bot_linked(p_user) then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return public.assistant_company(p_user, p_key);
end $$;

create or replace function public.bot_save_message(p_secret text, p_user uuid, p_channel text, p_role text, p_body text, p_cards jsonb, p_intent text) returns void
language plpgsql volatile security definer set search_path = public as $$
begin
  if not public.alert_cron_ok(p_secret) or not public.bot_linked(p_user) then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if p_channel not in ('telegram', 'whatsapp') then raise exception 'unknown channel'; end if;
  insert into public.assistant_messages (user_id, channel, role, body_text, structured_cards, intent_matched)
    values (p_user, p_channel, p_role, p_body, coalesce(p_cards, '[]'::jsonb), p_intent);
end $$;

-- The daily briefing: claim up to p_limit linked chats with it on that have not had today's (India
-- date). Claiming marks today first, so overlapping runs never send twice.
create or replace function public.claim_messaging_briefs(p_secret text, p_provider text, p_limit int default 50)
returns table (user_id uuid, chat_id text)
language plpgsql volatile security definer set search_path = public as $$
declare today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not public.alert_cron_ok(p_secret) then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return query
  with due as (
    select l.id from public.user_messaging_links l
    where l.provider = p_provider and l.external_chat_id is not null and l.daily_brief_enabled
      and (l.last_brief_on is null or l.last_brief_on < today) and not public.deletion_pending(l.user_id)
    order by l.last_brief_on nulls first, l.id
    limit least(greatest(p_limit, 0), 200)
    for update skip locked
  )
  update public.user_messaging_links l set last_brief_on = today from due where l.id = due.id
  returning l.user_id, l.external_chat_id;
end $$;

-- One AI reply for the assistant, when no rule matched. Same consent, pause and shared daily and
-- monthly limits as Prepare (it adds a call to hosted_ai_days), and at most 15 a day per candidate.
-- It does not use the candidate's Prepare allowance. Returns ok, or the reason it was refused.
create or replace function public.assistant_ai_claim(p_secret text, p_user uuid) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  per_day constant integer := 15;
  day_cap constant integer := 100;
  month_cap constant integer := 1500;
  today date := current_date;
  a public.accounts;
  engine jsonb;
  why text;
begin
  if not public.alert_cron_ok(p_secret) then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  perform pg_advisory_xact_lock(hashtext('hosted_ai'));
  select * into a from public.accounts where user_id = p_user;
  if a.user_id is null or public.deletion_pending(p_user) then return jsonb_build_object('ok', false, 'reason', 'paused'); end if;
  engine := public.hosted_engine();
  if a.hosted_ai_agreed_at is null or not (engine->>'provider' = any(a.hosted_ai_agreed_providers)) then why := 'consent';
  elsif public.hosted_ai_paused() then why := 'paused';
  elsif (select count(*) from public.assistant_messages m where m.user_id = p_user and m.role = 'assistant' and m.intent_matched = 'ai'
         and m.created_at >= now() - interval '1 day') >= per_day then why := 'limit';
  elsif coalesce((select calls from public.hosted_ai_days where day = today), 0) >= day_cap
     or coalesce((select sum(calls) from public.hosted_ai_days where day >= date_trunc('month', now())::date), 0) >= month_cap then why := 'busy';
  end if;
  if why is not null then return jsonb_build_object('ok', false, 'reason', why); end if;
  insert into public.hosted_ai_days as d (day, calls) values (today, 1) on conflict (day) do update set calls = d.calls + 1;
  return jsonb_build_object('ok', true, 'provider', engine->>'provider', 'model', engine->>'model');
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'bot_chat_user(text, text, text)', 'bot_link_chat(text, text, text, text)', 'bot_unlink_chat(text, text, text)',
    'bot_assistant_snapshot(text, uuid)', 'bot_assistant_company(text, uuid, text)',
    'bot_save_message(text, uuid, text, text, text, jsonb, text)', 'claim_messaging_briefs(text, text, int)',
    'assistant_ai_claim(text, uuid)'] loop
    execute format('revoke all on function public.%s from public, authenticated', f);
    execute format('grant execute on function public.%s to anon', f);
  end loop;
end $$;
