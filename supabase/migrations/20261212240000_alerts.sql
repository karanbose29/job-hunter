-- B4: alerts. A digest of what needs the candidate (tasks due, follow-ups, applications to
-- confirm, new matching jobs), shown in the app and, only if the candidate turns it on, emailed
-- daily or weekly. Email is off by default.
--
-- The scheduled sender has no signed-in candidate and the app holds no all-access key. Instead it
-- gets two narrow functions, unlocked by a long random secret whose SHA-256 hash is stored in
-- alert_cron_keys (set by the founder in the SQL editor; see DEPLOYMENT.md). Without a key row,
-- they refuse.

create table public.alert_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  email_enabled boolean not null default false,
  frequency text not null default 'weekly' check (frequency in ('daily', 'weekly')),
  -- ISO weekday for weekly digests: 1 = Monday ... 7 = Sunday.
  weekday smallint not null default 1 check (weekday between 1 and 7),
  include_tasks boolean not null default true,
  include_follow_ups boolean not null default true,
  include_jobs boolean not null default true,
  unsubscribe_token uuid not null default gen_random_uuid() unique,
  last_sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.alert_deliveries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  -- The day (India time) the digest is for. One per candidate per day, so a retried run never sends twice.
  period date not null,
  status text not null default 'sending' check (status in ('sending', 'sent', 'failed', 'skipped')),
  detail text check (length(detail) <= 300),
  counts jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (user_id, period)
);
create index alert_deliveries_by_user on public.alert_deliveries (user_id, created_at desc, id desc);

create table public.alert_cron_keys (
  key_hash bytea primary key,
  created_at timestamptz not null default now()
);

alter table public.alert_settings enable row level security;
alter table public.alert_deliveries enable row level security;
alter table public.alert_cron_keys enable row level security;

create policy alert_settings_own_read on public.alert_settings for select to authenticated using (user_id = auth.uid());
create policy alert_deliveries_own_read on public.alert_deliveries for select to authenticated using (user_id = auth.uid());
-- Candidates read their own rows; every change goes through the functions below.
revoke all on public.alert_settings, public.alert_deliveries, public.alert_cron_keys from anon, authenticated;
grant select on public.alert_settings, public.alert_deliveries to authenticated;

create trigger alert_settings_touch before update on public.alert_settings for each row execute function public.touch_updated_at();
create trigger zz_refuse_while_deleting before insert or update on public.alert_settings
  for each row execute function public.refuse_while_deleting();

-- ---------- the digest ----------

-- What needs the candidate, as of p_now. New jobs are those first seen after p_since that the
-- stored match says meet or partly meet their preferences, and are not dismissed, gone or saved.
create function public.alert_digest(p_user uuid, p_since timestamptz, p_now timestamptz default now()) returns jsonb
language sql stable security definer set search_path = public as $$
  with f as (
    select coalesce(a.include_tasks, true) as tasks, coalesce(a.include_follow_ups, true) as follow_ups,
           coalesce(a.include_jobs, true) as jobs, (p_now at time zone 'Asia/Kolkata')::date as today
    from (select 1) one left join public.alert_settings a on a.user_id = p_user
  ),
  due as (
    select t.id, t.title, t.due_on, j.id as job_id, j.title as job_title, j.company
    from public.tasks t
    left join public.applications ap on ap.id = t.application_id
    left join public.jobs j on j.id = ap.job_id
    where t.user_id = p_user and t.done_at is null and t.due_on <= (select today from f) and (select tasks from f)
    order by t.due_on, t.created_at, t.id
  ),
  fu as (
    select ap.id, j.id as job_id, j.title, j.company, ap.follow_up_from
    from public.applications ap join public.jobs j on j.id = ap.job_id
    where ap.user_id = p_user and ap.stage = 'applied' and ap.follow_up_from <= p_now - interval '7 days' and (select follow_ups from f)
    order by ap.follow_up_from, ap.id
  ),
  cf as (
    select ap.id, j.id as job_id, j.title, j.company
    from public.applications ap join public.jobs j on j.id = ap.job_id
    where ap.user_id = p_user and ap.awaiting_confirmation and (ap.confirm_snoozed_until is null or ap.confirm_snoozed_until <= p_now)
      and (select follow_ups from f)
    order by ap.external_opened_at nulls last, ap.id
  ),
  nj as (
    select fj.id, fj.title, fj.company, fj.location, fj.match_level
    from public.found_jobs fj
    where fj.user_id = p_user and fj.first_seen_at > p_since and fj.match_level in ('meets', 'partly')
      and fj.dismissed_at is null and fj.gone_at is null and fj.saved_job_id is null and (select jobs from f)
    order by (fj.match_level = 'meets') desc, fj.first_seen_at desc, fj.id
  )
  select jsonb_build_object(
    'today', (select today from f),
    'tasks', jsonb_build_object('count', (select count(*) from due), 'overdue', (select count(*) from due where due_on < (select today from f)),
      'items', coalesce((select jsonb_agg(to_jsonb(d)) from (select * from due limit 20) d), '[]'::jsonb)),
    'follow_ups', jsonb_build_object('count', (select count(*) from fu),
      'items', coalesce((select jsonb_agg(to_jsonb(x)) from (select * from fu limit 20) x), '[]'::jsonb)),
    'confirm', jsonb_build_object('count', (select count(*) from cf),
      'items', coalesce((select jsonb_agg(to_jsonb(x)) from (select * from cf limit 20) x), '[]'::jsonb)),
    'jobs', jsonb_build_object('count', (select count(*) from nj),
      'items', coalesce((select jsonb_agg(to_jsonb(x)) from (select * from nj limit 10) x), '[]'::jsonb))
  );
$$;
revoke all on function public.alert_digest(uuid, timestamptz, timestamptz) from public, anon, authenticated;

-- The signed-in candidate's digest. New jobs: since the last email, or the last 7 days.
create function public.my_alert_digest() returns jsonb
language sql stable security definer set search_path = public as $$
  select public.alert_digest(auth.uid(),
    greatest(now() - interval '7 days', coalesce((select last_sent_at from public.alert_settings where user_id = auth.uid()), now() - interval '7 days')))
  where auth.uid() is not null;
$$;
revoke all on function public.my_alert_digest() from public, anon;
grant execute on function public.my_alert_digest() to authenticated;

create function public.save_alert_settings(
  p_email_enabled boolean, p_frequency text, p_weekday smallint, p_tasks boolean, p_follow_ups boolean, p_jobs boolean
) returns public.alert_settings
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); r public.alert_settings;
begin
  if uid is null then raise exception 'not signed in'; end if;
  insert into public.alert_settings (user_id, email_enabled, frequency, weekday, include_tasks, include_follow_ups, include_jobs)
  values (uid, p_email_enabled, p_frequency, p_weekday, p_tasks, p_follow_ups, p_jobs)
  on conflict (user_id) do update set email_enabled = excluded.email_enabled, frequency = excluded.frequency, weekday = excluded.weekday,
    include_tasks = excluded.include_tasks, include_follow_ups = excluded.include_follow_ups, include_jobs = excluded.include_jobs
  returning * into r;
  return r;
end $$;
revoke all on function public.save_alert_settings(boolean, text, smallint, boolean, boolean, boolean) from public, anon;
grant execute on function public.save_alert_settings(boolean, text, smallint, boolean, boolean, boolean) to authenticated;

-- One-click unsubscribe from the email footer: no sign-in, only the candidate's private token.
create function public.unsubscribe_alerts(p_token uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update public.alert_settings set email_enabled = false where unsubscribe_token = p_token;
  get diagnostics n = row_count;
  return n > 0;
end $$;
revoke all on function public.unsubscribe_alerts(uuid) from public;
grant execute on function public.unsubscribe_alerts(uuid) to anon, authenticated;

-- ---------- the scheduled sender ----------

create function public.alert_cron_ok(p_secret text) returns boolean
language sql stable security definer set search_path = public as $$
  select length(coalesce(p_secret, '')) >= 32
     and exists (select 1 from public.alert_cron_keys where key_hash = extensions.digest(p_secret, 'sha256'));
$$;
revoke all on function public.alert_cron_ok(text) from public, anon, authenticated;

-- Claim up to p_limit digests due today (India time) and return what to send. Each is claimed by
-- inserting today's delivery row first, so a repeated or overlapping run never sends twice. Empty
-- digests are recorded as skipped and not returned.
create function public.claim_alert_digests(p_secret text, p_limit int default 50)
returns table (delivery_id uuid, email text, unsubscribe_token uuid, frequency text, digest jsonb)
language plpgsql security definer set search_path = public as $$
declare
  today date := (now() at time zone 'Asia/Kolkata')::date;
  dow int := extract(isodow from (now() at time zone 'Asia/Kolkata'))::int;
  s record; d jsonb; did uuid; total int;
begin
  if not public.alert_cron_ok(p_secret) then raise exception 'not allowed'; end if;
  for s in
    select a.*, u.email as user_email from public.alert_settings a
    join auth.users u on u.id = a.user_id
    where a.email_enabled and u.email is not null and u.email_confirmed_at is not null
      and (a.frequency = 'daily' or a.weekday = dow)
      and not exists (select 1 from public.alert_deliveries x where x.user_id = a.user_id and x.period = today)
      and not exists (select 1 from public.account_deletions z where z.user_id = a.user_id)
    order by a.last_sent_at nulls first, a.user_id
    limit least(greatest(p_limit, 0), 100)
    for update of a skip locked
  loop
    insert into public.alert_deliveries (user_id, period) values (s.user_id, today)
      on conflict (user_id, period) do nothing returning id into did;
    continue when did is null;
    d := public.alert_digest(s.user_id,
      greatest(now() - case when s.frequency = 'daily' then interval '2 days' else interval '8 days' end,
               coalesce(s.last_sent_at, now() - case when s.frequency = 'daily' then interval '1 day' else interval '7 days' end)));
    total := (d->'tasks'->>'count')::int + (d->'follow_ups'->>'count')::int + (d->'confirm'->>'count')::int + (d->'jobs'->>'count')::int;
    update public.alert_deliveries set counts = jsonb_build_object(
      'tasks', d->'tasks'->'count', 'follow_ups', d->'follow_ups'->'count', 'confirm', d->'confirm'->'count', 'jobs', d->'jobs'->'count')
      where id = did;
    if total = 0 then
      update public.alert_deliveries set status = 'skipped', detail = 'Nothing new', finished_at = now() where id = did;
      continue;
    end if;
    delivery_id := did; email := s.user_email; unsubscribe_token := s.unsubscribe_token; frequency := s.frequency; digest := d;
    return next;
  end loop;
end $$;
revoke all on function public.claim_alert_digests(text, int) from public, authenticated;
grant execute on function public.claim_alert_digests(text, int) to anon;

create function public.record_alert_delivery(p_secret text, p_delivery uuid, p_status text, p_detail text)
returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  if not public.alert_cron_ok(p_secret) then raise exception 'not allowed'; end if;
  if p_status not in ('sent', 'failed', 'skipped') then raise exception 'bad status'; end if;
  update public.alert_deliveries set status = p_status, detail = left(p_detail, 300), finished_at = now()
    where id = p_delivery and status = 'sending' returning user_id into uid;
  if p_status = 'sent' and uid is not null then
    update public.alert_settings set last_sent_at = now() where user_id = uid;
  end if;
end $$;
revoke all on function public.record_alert_delivery(text, uuid, text, text) from public, authenticated;
grant execute on function public.record_alert_delivery(text, uuid, text, text) to anon;
