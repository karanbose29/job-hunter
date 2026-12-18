-- Learning signals: how well the CV reader did, and short labels for what it and the catalog miss,
-- so an admin can see where Job Hunter goes wrong and (in a later change) teach it. No AI is used.
--
-- - cv_parse_metrics: one row per CV-based profile a candidate approves. Numbers only: whether the
--   name, headline and dates the reader drafted were kept, and how many skills were kept, removed
--   and added. No CV text.
-- - learning_signals: short labels (a heading, a skill, an employer's name, a kind of draft), never a
--   sentence, an email address, a phone number or a link. The function that writes them checks this.
-- - Both are the candidate's: they read their own rows (and export them), are frozen while their
--   account is being deleted, and go with the account. Nobody writes them directly: only
--   record_learning, for the signed-in candidate, which cannot mark anything reviewed.
-- - Admins see totals only, through admin_learning_summary, which leaves out accounts being deleted
--   or in the bin and shows a label only once 3 or more different people have produced it.
-- - Rows older than 180 days are deleted as new ones arrive.
-- Safe to run twice.

create table if not exists public.cv_parse_metrics (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  file_ext text not null check (file_ext in ('pdf', 'docx', 'doc', 'odt', 'rtf', 'txt', 'other')),
  name_correct boolean,
  headline_correct boolean,
  dates_correct boolean,
  skills_drafted integer not null default 0 check (skills_drafted between 0 and 1000),
  skills_kept integer not null default 0 check (skills_kept between 0 and 1000),
  skills_removed integer not null default 0 check (skills_removed between 0 and 1000),
  skills_added integer not null default 0 check (skills_added between 0 and 1000),
  roles_manual integer not null default 0 check (roles_manual between 0 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists cv_parse_metrics_user_idx on public.cv_parse_metrics (user_id);
create index if not exists cv_parse_metrics_created_idx on public.cv_parse_metrics (created_at desc);

create table if not exists public.learning_signals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  signal_type text not null check (signal_type in ('cv_heading_unmatched', 'cv_skill_added', 'cv_skill_removed', 'external_job_company', 'draft_edited')),
  normalized_label text not null check (char_length(normalized_label) between 1 and 80),
  raw_display_label text check (raw_display_label is null or char_length(raw_display_label) between 1 and 80),
  source_meta jsonb not null default '{}'::jsonb check (jsonb_typeof(source_meta) = 'object' and length(source_meta::text) <= 300),
  status text not null default 'new' check (status in ('new', 'approved', 'ignored')),
  created_at timestamptz not null default now()
);
create index if not exists learning_signals_label_idx on public.learning_signals (signal_type, normalized_label);
create index if not exists learning_signals_user_idx on public.learning_signals (user_id);
create index if not exists learning_signals_created_idx on public.learning_signals (created_at desc);

alter table public.cv_parse_metrics enable row level security;
alter table public.learning_signals enable row level security;
revoke all on public.cv_parse_metrics, public.learning_signals from public, anon, authenticated;
grant select on public.cv_parse_metrics, public.learning_signals to authenticated;
drop policy if exists cv_parse_metrics_own on public.cv_parse_metrics;
create policy cv_parse_metrics_own on public.cv_parse_metrics for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists learning_signals_own on public.learning_signals;
create policy learning_signals_own on public.learning_signals for select to authenticated using (user_id = (select auth.uid()));

drop trigger if exists zz_refuse_while_deleting on public.cv_parse_metrics;
create trigger zz_refuse_while_deleting before insert or update on public.cv_parse_metrics
  for each row execute function public.refuse_while_deleting();
drop trigger if exists zz_refuse_while_deleting on public.learning_signals;
create trigger zz_refuse_while_deleting before insert or update on public.learning_signals
  for each row execute function public.refuse_while_deleting();

-- A label as stored: lower case, single spaces. Null for anything that is not a short label: over
-- 80 characters or 6 words, or with an @, a link, or a run of digits (a phone number, a date).
create or replace function public.learning_label(p text) returns text
language sql immutable set search_path = public as $$
  select case
    when l = '' or char_length(l) > 80 or array_length(regexp_split_to_array(l, ' '), 1) > 6
      or l ~ '@' or l ~ '(https?:|www\.)' or l ~ '[0-9][0-9 ()+-]{3,}[0-9]' then null
    else l end
  from (select lower(regexp_replace(btrim(coalesce(p, '')), '\s+', ' ', 'g')) l) s
$$;

-- Record one approval's numbers (p_metrics, or null) and its labels (p_signals: up to 60 of
-- {type, label, display?, meta?}) for the signed-in candidate. A label that is not short is skipped,
-- not stored. The app calls this after the candidate's own action, and ignores a failure.
create or replace function public.record_learning(p_metrics jsonb, p_signals jsonb) returns integer
language plpgsql volatile security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  s jsonb;
  lbl text;
  shown text;
  meta jsonb;
  n integer := 0;
begin
  if uid is null then raise exception 'not signed in' using errcode = 'insufficient_privilege'; end if;
  if p_signals is not null and (jsonb_typeof(p_signals) <> 'array' or jsonb_array_length(p_signals) > 60) then raise exception 'too many signals'; end if;
  -- No more than 2,000 labels a candidate in 180 days, checked under a lock.
  perform pg_advisory_xact_lock(hashtext('learning:' || uid::text));
  if (select count(*) from public.learning_signals where user_id = uid) >= 2000 then return 0; end if;

  if p_metrics is not null then
    insert into public.cv_parse_metrics (user_id, file_ext, name_correct, headline_correct, dates_correct, skills_drafted, skills_kept, skills_removed, skills_added, roles_manual)
    values (uid,
      case when p_metrics->>'file_ext' in ('pdf', 'docx', 'doc', 'odt', 'rtf', 'txt') then p_metrics->>'file_ext' else 'other' end,
      (p_metrics->>'name_correct')::boolean, (p_metrics->>'headline_correct')::boolean, (p_metrics->>'dates_correct')::boolean,
      coalesce((p_metrics->>'skills_drafted')::integer, 0), coalesce((p_metrics->>'skills_kept')::integer, 0),
      coalesce((p_metrics->>'skills_removed')::integer, 0), coalesce((p_metrics->>'skills_added')::integer, 0),
      coalesce((p_metrics->>'roles_manual')::integer, 0));
  end if;

  for s in select * from jsonb_array_elements(coalesce(p_signals, '[]'::jsonb)) loop
    lbl := public.learning_label(s->>'label');
    if lbl is null or coalesce(s->>'type', '') not in ('cv_heading_unmatched', 'cv_skill_added', 'cv_skill_removed', 'external_job_company', 'draft_edited') then continue; end if;
    shown := regexp_replace(btrim(coalesce(s->>'display', '')), '\s+', ' ', 'g');
    if public.learning_label(shown) is null then shown := null; end if;
    -- Only these details, each short: the file type, the job site and its board, the draft's kind and how much of it changed.
    select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) into meta from jsonb_each(case when jsonb_typeof(s->'meta') = 'object' then s->'meta' else '{}'::jsonb end) e(k, v)
      where k in ('file_ext', 'host', 'provider', 'board', 'kind', 'edit_ratio') and length(v::text) <= 60;
    -- An employer already in the catalog is not news.
    if s->>'type' = 'external_job_company' and (
      exists (select 1 from public.catalog_companies c where public.company_key(c.company) = public.company_key(lbl))
      or (meta ? 'provider' and meta ? 'board' and exists (select 1 from public.catalog_companies c where c.provider = meta->>'provider' and lower(c.board) = lower(meta->>'board')))) then continue; end if;
    insert into public.learning_signals (user_id, signal_type, normalized_label, raw_display_label, source_meta)
      values (uid, s->>'type', lbl, shown, meta);
    n := n + 1;
  end loop;

  -- Keep 180 days: a few old rows go each time, so nothing else needs to run for it.
  delete from public.learning_signals where id in (select id from public.learning_signals where created_at < now() - interval '180 days' limit 200);
  delete from public.cv_parse_metrics where id in (select id from public.cv_parse_metrics where created_at < now() - interval '180 days' limit 200);
  return n;
end $$;
revoke all on function public.record_learning(jsonb, jsonb) from public, anon;
grant execute on function public.record_learning(jsonb, jsonb) to authenticated;

-- Admin: CV reader accuracy by file type, and labels ready for review (3 or more different people),
-- over the last p_days. Accounts being deleted or in the bin are left out. No user ids leave here.
create or replace function public.admin_learning_summary(p_days integer default 90) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare since timestamptz := now() - make_interval(days => least(greatest(coalesce(p_days, 90), 1), 180));
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return jsonb_build_object(
    'since', since,
    'accuracy', coalesce((
      select jsonb_agg(to_jsonb(a) order by a.cvs desc, a.file_ext) from (
        select m.file_ext, count(*) cvs,
          round(100.0 * count(*) filter (where m.name_correct) / nullif(count(m.name_correct), 0)) "name",
          round(100.0 * count(*) filter (where m.headline_correct) / nullif(count(m.headline_correct), 0)) headline,
          round(100.0 * count(*) filter (where m.dates_correct) / nullif(count(m.dates_correct), 0)) dates,
          round(100.0 * sum(m.skills_kept) / nullif(sum(m.skills_drafted), 0)) skills_kept,
          sum(m.skills_added) skills_added, sum(m.roles_manual) roles_manual
        from public.cv_parse_metrics m
        where m.created_at >= since and not public.deletion_pending(m.user_id)
          and not exists (select 1 from public.admin_bin b where b.user_id = m.user_id)
        group by m.file_ext) a), '[]'::jsonb),
    'ready', coalesce((
      select jsonb_agg(jsonb_build_object('type', r.signal_type, 'labels', r.labels, 'top', r.top) order by r.labels desc)
      from (
        select x.signal_type, count(*) labels,
          (jsonb_agg(jsonb_build_object('label', x.shown, 'people', x.people) order by x.people desc, x.shown))
            -> 0 top
        from (
          select l.signal_type, l.normalized_label, max(coalesce(l.raw_display_label, l.normalized_label)) shown, count(distinct l.user_id) people
          from public.learning_signals l
          where l.created_at >= since and l.status = 'new' and not public.deletion_pending(l.user_id)
            and not exists (select 1 from public.admin_bin b where b.user_id = l.user_id)
          group by l.signal_type, l.normalized_label
          having count(distinct l.user_id) >= 3) x
        group by x.signal_type) r), '[]'::jsonb));
end $$;
revoke all on function public.admin_learning_summary(integer) from public, anon;
grant execute on function public.admin_learning_summary(integer) to authenticated;
