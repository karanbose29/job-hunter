-- Learning rules: what an admin approves from the learning signals, read by the CV reader on every
-- upload, so it changes what Job Hunter does without a deploy. No AI is used.
--
-- - parser_heading_aliases: a CV heading the reader did not know ("Domain Knowledge") and the section
--   it starts.
-- - skill_dictionary_rules: a skill to find in CVs (add), or a tag the reader should stop taking from
--   CV text (suppress).
-- - Both hold short labels approved by an admin, nothing about anyone, so anyone may read the active
--   ones. Nobody writes them directly: only the admin functions below, which log to Recent changes.
--   A rule is turned off rather than deleted, so a mistake is undone without a deploy.
-- - admin_learning_queue lists a label only once 3 or more different people have produced it,
--   leaving out accounts in the bin or being deleted, and labels already approved or ignored.
-- Roles typed under Other stay in role_title_bank, which has its own review. Safe to run twice.

create table if not exists public.parser_heading_aliases (
  id uuid primary key default gen_random_uuid(),
  alias_normalized text not null unique check (char_length(alias_normalized) between 1 and 80),
  display_label text not null check (char_length(display_label) between 1 and 80),
  canonical_section text not null check (canonical_section in ('summary', 'experience', 'education', 'skills', 'certifications', 'achievements', 'projects', 'other')),
  is_active boolean not null default true,
  approved_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.skill_dictionary_rules (
  id uuid primary key default gen_random_uuid(),
  skill_normalized text not null unique check (char_length(skill_normalized) between 1 and 80),
  display_label text not null check (char_length(display_label) between 1 and 80),
  rule_action text not null default 'add' check (rule_action in ('add', 'suppress')),
  is_active boolean not null default true,
  approved_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.parser_heading_aliases enable row level security;
alter table public.skill_dictionary_rules enable row level security;
revoke all on public.parser_heading_aliases, public.skill_dictionary_rules from public, anon, authenticated;
grant select on public.parser_heading_aliases, public.skill_dictionary_rules to anon, authenticated;
drop policy if exists parser_heading_aliases_active on public.parser_heading_aliases;
create policy parser_heading_aliases_active on public.parser_heading_aliases for select to anon, authenticated using (is_active);
drop policy if exists skill_dictionary_rules_active on public.skill_dictionary_rules;
create policy skill_dictionary_rules_active on public.skill_dictionary_rules for select to anon, authenticated using (is_active);

-- Admin: labels ready for review, most people first. p_type narrows to one kind; null for all.
create or replace function public.admin_learning_queue(p_type text default null) returns table (
  signal_type text, normalized_label text, display_label text, people integer, events integer, last_seen timestamptz, sample_meta jsonb
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return query
    select l.signal_type, l.normalized_label,
      mode() within group (order by coalesce(l.raw_display_label, l.normalized_label)),
      count(distinct l.user_id)::integer, count(*)::integer, max(l.created_at),
      (array_agg(l.source_meta order by l.created_at desc))[1]
    from public.learning_signals l
    where l.status = 'new' and (p_type is null or l.signal_type = p_type)
      and not public.deletion_pending(l.user_id)
      and not exists (select 1 from public.admin_bin b where b.user_id = l.user_id)
      and not exists (select 1 from public.learning_signals d where d.signal_type = l.signal_type and d.normalized_label = l.normalized_label and d.status <> 'new')
    group by l.signal_type, l.normalized_label
    having count(distinct l.user_id) >= 3
    order by count(distinct l.user_id) desc, max(l.created_at) desc
    limit 200;
end $$;
revoke all on function public.admin_learning_queue(text) from public, anon;
grant execute on function public.admin_learning_queue(text) to authenticated;

-- Admin: approve or ignore one label. Approving makes its rule: a heading needs p_section; an added
-- skill may be renamed (p_display); a removed skill is suppressed; a company needs p_provider and
-- p_board and joins the catalog (already listed is fine); a rewritten draft is only marked seen.
create or replace function public.admin_review_learning(p_type text, p_label text, p_approve boolean,
  p_display text default null, p_section text default null, p_provider text default null, p_board text default null) returns void
language plpgsql volatile security definer set search_path = public as $$
declare
  shown text := regexp_replace(btrim(coalesce(p_display, '')), '\s+', ' ', 'g');
  rows integer;
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if p_approve is null then raise exception 'approve or ignore'; end if;
  if not exists (select 1 from public.learning_signals where signal_type = p_type and normalized_label = p_label and status = 'new') then
    raise exception 'label not found';
  end if;
  if shown = '' then
    select coalesce(max(raw_display_label), p_label) into shown from public.learning_signals where signal_type = p_type and normalized_label = p_label;
  end if;
  if p_approve then
    if public.learning_label(shown) is null then raise exception 'give a short name: up to 6 words, with no @, link or digits'; end if;
    if p_type = 'cv_heading_unmatched' then
      if p_section is null or p_section not in ('summary', 'experience', 'education', 'skills', 'certifications', 'achievements', 'projects', 'other') then raise exception 'choose a section'; end if;
      insert into public.parser_heading_aliases (alias_normalized, display_label, canonical_section, approved_by)
        values (p_label, shown, p_section, auth.uid())
        on conflict (alias_normalized) do update set display_label = excluded.display_label, canonical_section = excluded.canonical_section, is_active = true, approved_by = excluded.approved_by, updated_at = now();
    elsif p_type in ('cv_skill_added', 'cv_skill_removed') then
      insert into public.skill_dictionary_rules (skill_normalized, display_label, rule_action, approved_by)
        values (case when p_type = 'cv_skill_added' then public.learning_label(shown) else p_label end, shown,
                case when p_type = 'cv_skill_added' then 'add' else 'suppress' end, auth.uid())
        on conflict (skill_normalized) do update set display_label = excluded.display_label, rule_action = excluded.rule_action, is_active = true, approved_by = excluded.approved_by, updated_at = now();
    elsif p_type = 'external_job_company' then
      if p_provider is null or p_board is null then raise exception 'give the job board and its name'; end if;
      begin
        perform public.admin_add_catalog_company(p_provider, p_board, shown);
      exception when others then
        if sqlerrm <> 'already listed' then raise; end if;
      end;
    elsif p_type <> 'draft_edited' then
      raise exception 'unknown kind of label';
    end if;
  end if;
  update public.learning_signals set status = case when p_approve then 'approved' else 'ignored' end
    where signal_type = p_type and normalized_label = p_label and status = 'new';
  get diagnostics rows = row_count;
  insert into public.admin_log (admin_id, action, detail)
    values (auth.uid(), case when p_approve then 'learning_approve' else 'learning_ignore' end, left(p_type || ': ' || shown || coalesce(' → ' || p_section, ''), 200));
end $$;
revoke all on function public.admin_review_learning(text, text, boolean, text, text, text, text) from public, anon;
grant execute on function public.admin_review_learning(text, text, boolean, text, text, text, text) to authenticated;

-- Admin: every rule, on and off, newest first.
create or replace function public.admin_list_learning_rules() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return jsonb_build_object(
    'headings', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'label', h.display_label, 'section', h.canonical_section, 'active', h.is_active, 'at', h.updated_at) order by h.updated_at desc) from public.parser_heading_aliases h), '[]'::jsonb),
    'skills', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'label', s.display_label, 'action', s.rule_action, 'active', s.is_active, 'at', s.updated_at) order by s.updated_at desc) from public.skill_dictionary_rules s), '[]'::jsonb));
end $$;
revoke all on function public.admin_list_learning_rules() from public, anon;
grant execute on function public.admin_list_learning_rules() to authenticated;

-- Admin: turn one rule off, or back on. Takes effect on the next CV read.
create or replace function public.admin_set_learning_rule(p_kind text, p_id uuid, p_active boolean) returns void
language plpgsql volatile security definer set search_path = public as $$
declare name text;
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if p_active is null then raise exception 'on or off'; end if;
  if p_kind = 'heading' then
    update public.parser_heading_aliases set is_active = p_active, updated_at = now() where id = p_id returning display_label into name;
  elsif p_kind = 'skill' then
    update public.skill_dictionary_rules set is_active = p_active, updated_at = now() where id = p_id returning display_label into name;
  else
    raise exception 'unknown kind of rule';
  end if;
  if name is null then raise exception 'rule not found'; end if;
  insert into public.admin_log (admin_id, action, detail) values (auth.uid(), case when p_active then 'learning_rule_on' else 'learning_rule_off' end, left(p_kind || ': ' || name, 200));
end $$;
revoke all on function public.admin_set_learning_rule(text, uuid, boolean) from public, anon;
grant execute on function public.admin_set_learning_rule(text, uuid, boolean) to authenticated;
