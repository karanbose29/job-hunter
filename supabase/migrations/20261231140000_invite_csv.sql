-- Beta invites from a CSV: up to 100 at a time, with a first name for the greeting.
--
-- Privacy: the first name is kept only while the email address is: the trigger below clears it
-- whenever the email is cleared (used, revoked or expired invites). Safe to run twice.

alter table public.invite_links add column if not exists first_name text check (first_name is null or length(first_name) <= 40);
alter table public.invite_links drop constraint if exists invite_links_first_name_personal;
alter table public.invite_links add constraint invite_links_first_name_personal check (first_name is null or kind = 'personal');

create or replace function public.invite_links_clear_name() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.email is null then new.first_name := null; end if;
  return new;
end $$;
revoke all on function public.invite_links_clear_name() from public, anon, authenticated;
drop trigger if exists invite_links_clear_name on public.invite_links;
create trigger invite_links_clear_name before insert or update on public.invite_links
  for each row execute function public.invite_links_clear_name();

-- Make personal invites for up to 100 emails, each with an optional first name (p_names, same order). Returns, per email, the code to send, or why not:
-- 'has_account' (already signed up), 'bad_email', or 'pending' (an unused invite exists: its code,
-- bonus and expiry are returned so it can be sent again, unchanged).
create or replace function public.admin_create_invites(p_emails text[], p_names text[], p_group text, p_runs integer, p_cv integer)
returns table (email text, code text, status text, bonus_runs integer, bonus_cv integer, expires_at timestamptz, first_name text)
language plpgsql volatile security definer set search_path = public, auth, extensions as $$
declare
  e text; g text := nullif(public.join_source_normal(regexp_replace(btrim(coalesce(p_group, '')), '\s+', '-', 'g')), ''); existing public.invite_links; c text; n integer := 0;
  i integer := 0; nm text;
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if coalesce(array_length(p_emails, 1), 0) = 0 then raise exception 'add at least one email'; end if;
  if array_length(p_emails, 1) > 100 then raise exception 'at most 100 emails at a time'; end if;
  if p_runs is null or p_runs not between 0 and 20 or p_cv is null or p_cv not between 0 and 5 then raise exception 'bonus out of range'; end if;
  perform public.invite_purge_now();
  foreach e in array p_emails loop
    i := i + 1;
    e := lower(btrim(e));
    -- A first name, up to 40 characters, with no digits, markup or punctuation beyond . ' -
    -- (the app checks it more strictly first; this is the backstop).
    nm := nullif(btrim(coalesce(p_names[i], '')), '');
    if nm is not null and (length(nm) > 40 or nm ~ '[[:cntrl:][:digit:]<>"&@/\\;:!?()\[\]{}=+*#$%^|~`_,]') then nm := null; end if;
    first_name := null;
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
      if existing.first_name is null and nm is not null then
        update public.invite_links set first_name = nm where id = existing.id;
      end if;
      email := e; code := existing.code; status := 'pending'; first_name := coalesce(existing.first_name, nm);
      bonus_runs := existing.bonus_runs; bonus_cv := existing.bonus_cv; expires_at := existing.expires_at; return next; continue;
    end if;
    c := lower(substr(translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/=', ''), 1, 16));
    insert into public.invite_links (kind, code, group_label, email, first_name, bonus_runs, bonus_cv, max_uses, expires_at, created_by)
      values ('personal', c, g, e, nm, p_runs, p_cv, 1, now() + interval '30 days', auth.uid());
    n := n + 1;
    email := e; code := c; status := 'new'; first_name := nm; bonus_runs := p_runs; bonus_cv := p_cv; expires_at := now() + interval '30 days'; return next;
  end loop;
  insert into public.admin_log (admin_id, action, amount, detail)
    values (auth.uid(), 'invites', n, coalesce(g, '') || ' ' || p_runs || ' ' || p_cv);
end $$;
revoke all on function public.admin_create_invites(text[], text[], text, integer, integer) from public, anon;
grant execute on function public.admin_create_invites(text[], text[], text, integer, integer) to authenticated;

-- The earlier form, without names, kept so code deployed before this migration still works.
drop function if exists public.admin_create_invites(text[], text, integer, integer);
create function public.admin_create_invites(p_emails text[], p_group text, p_runs integer, p_cv integer)
returns table (email text, code text, status text, bonus_runs integer, bonus_cv integer, expires_at timestamptz)
language sql volatile security definer set search_path = public as $$
  select x.email, x.code, x.status, x.bonus_runs, x.bonus_cv, x.expires_at
  from public.admin_create_invites(p_emails, null::text[], p_group, p_runs, p_cv) x;
$$;
revoke all on function public.admin_create_invites(text[], text, integer, integer) from public, anon;
grant execute on function public.admin_create_invites(text[], text, integer, integer) to authenticated;

create or replace function public.admin_list_invites() returns jsonb
language plpgsql volatile security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  perform public.invite_purge_now();
  return jsonb_build_object(
    'groups', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'code', code, 'bonus_runs', bonus_runs, 'bonus_cv', bonus_cv,
        'max_uses', max_uses, 'uses', uses, 'active', active, 'created_at', created_at, 'last_used_at', last_used_at) order by created_at desc)
      from public.invite_links where kind = 'group'), '[]'::jsonb),
    'personal', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'code', code, 'email', email, 'first_name', first_name, 'group', group_label,
        'bonus_runs', bonus_runs, 'bonus_cv', bonus_cv, 'state',
          case when uses > 0 then 'joined' when not active then 'revoked' when expires_at < now() then 'expired' else 'pending' end,
        'email_status', email_status, 'created_at', created_at, 'expires_at', expires_at, 'used_at', last_used_at) order by created_at desc)
      from (select * from public.invite_links where kind = 'personal' order by created_at desc limit 200) x), '[]'::jsonb));
end $$;
revoke all on function public.admin_list_invites() from public, anon;
grant execute on function public.admin_list_invites() to authenticated;
