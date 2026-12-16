-- Admin bin: an admin can move an account to a bin for 30 days instead of deleting it at once.
--
-- Binning reuses account deletion's freeze (an account_deletions row): nothing of the account can
-- be added to or changed, background jobs and Job Hunter's AI skip it, and no CV can be uploaded.
-- It also blocks sign-in (auth.users.banned_until) and ends every session, so the person is out
-- within the hour their current access token has left.
--
-- Restore undoes all of that. Purge works like self-deletion: the CV files go first, through the
-- Storage API with the admin's own sign-in (allowed only for an account whose purge has started),
-- then the login, which removes every row. No service role key is involved.
--
-- Self-deletion on /account is unchanged and immediate.

create table public.admin_bin (
  user_id uuid primary key references auth.users (id) on delete cascade,
  binned_at timestamptz not null default now(),
  purge_after timestamptz not null default now() + interval '30 days',
  binned_by uuid references auth.users (id) on delete set null,
  reason text check (reason is null or char_length(reason) between 1 and 200),
  purging_at timestamptz
);
create index admin_bin_purge_after on public.admin_bin (purge_after);
alter table public.admin_bin enable row level security;
revoke all on public.admin_bin from public, anon, authenticated;

-- Storage policies: may this admin read and delete the CV files in this folder? Only while that
-- account's purge is under way.
create function public.admin_may_purge_folder(p_folder text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() and exists (
    select 1 from public.admin_bin b where b.user_id::text = p_folder and b.purging_at is not null);
$$;
revoke all on function public.admin_may_purge_folder(text) from public, anon;
grant execute on function public.admin_may_purge_folder(text) to authenticated;

create policy cvs_admin_purge_select on storage.objects for select to authenticated
  using (bucket_id = 'cvs' and public.admin_may_purge_folder((storage.foldername(name))[1]));
create policy cvs_admin_purge_delete on storage.objects for delete to authenticated
  using (bucket_id = 'cvs' and public.admin_may_purge_folder((storage.foldername(name))[1]));

-- Move an account to the bin. Not your own, not another admin's, not one already being deleted.
create function public.admin_bin_account(p_user uuid, p_reason text default null) returns timestamptz
language plpgsql volatile security definer set search_path = public, auth as $$
declare r text := nullif(left(btrim(coalesce(p_reason, '')), 200), ''); until timestamptz;
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if p_user = auth.uid() then raise exception 'you cannot bin your own account'; end if;
  if exists (select 1 from public.app_admins where user_id = p_user) then raise exception 'you cannot bin an admin'; end if;
  if not exists (select 1 from auth.users where id = p_user) then raise exception 'no such account'; end if;
  if exists (select 1 from public.admin_bin where user_id = p_user) then raise exception 'already in the bin'; end if;
  if public.deletion_pending(p_user) then raise exception 'account is being deleted'; end if;

  insert into public.admin_bin (user_id, binned_by, reason) values (p_user, auth.uid(), r)
    returning purge_after into until;
  insert into public.account_deletions (user_id) values (p_user);
  update public.cv_upload_attempts set status = 'failed', reason = 'account binned', finished_at = now()
    where user_id = p_user and status = 'reserved';
  update auth.users set banned_until = now() + interval '100 years' where id = p_user;
  delete from auth.sessions where user_id = p_user;
  insert into public.admin_log (admin_id, action, target_user, detail) values (auth.uid(), 'bin', p_user, r);
  return until;
end $$;
revoke all on function public.admin_bin_account(uuid, text) from public, anon;
grant execute on function public.admin_bin_account(uuid, text) to authenticated;

-- Take an account out of the bin, before its purge has started.
create function public.admin_restore_account(p_user uuid) returns void
language plpgsql volatile security definer set search_path = public, auth as $$
declare b public.admin_bin;
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  select * into b from public.admin_bin where user_id = p_user;
  if not found then raise exception 'not in the bin'; end if;
  if b.purging_at is not null then raise exception 'deletion has already started'; end if;
  delete from public.admin_bin where user_id = p_user;
  delete from public.account_deletions where user_id = p_user;
  update auth.users set banned_until = null where id = p_user;
  insert into public.admin_log (admin_id, action, target_user) values (auth.uid(), 'restore', p_user);
end $$;
revoke all on function public.admin_restore_account(uuid) from public, anon;
grant execute on function public.admin_restore_account(uuid) to authenticated;

-- Start deleting a binned account for good. p_confirm must be the account's email, or 'empty bin'
-- (the Empty bin button); it may be left out once the 30 days are up. Repeating it resumes.
create function public.admin_begin_purge(p_user uuid, p_confirm text default null) returns void
language plpgsql volatile security definer set search_path = public, auth as $$
declare b public.admin_bin; c text := lower(btrim(coalesce(p_confirm, '')));
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  select * into b from public.admin_bin where user_id = p_user;
  if not found then raise exception 'not in the bin'; end if;
  if b.purging_at is null then
    if c = '' and b.purge_after > now() then raise exception 'type the email to delete it before its 30 days are up'; end if;
    if c <> '' and c <> 'empty bin' and c <> (select lower(email) from auth.users where id = p_user) then
      raise exception 'the email does not match';
    end if;
    update public.admin_bin set purging_at = now() where user_id = p_user;
  end if;
end $$;
revoke all on function public.admin_begin_purge(uuid, text) from public, anon;
grant execute on function public.admin_begin_purge(uuid, text) to authenticated;

-- The last step, once every CV file is gone: delete the login, which removes every row. The log
-- keeps only that an account was deleted; the reason it was binned is cleared.
create function public.admin_finish_purge(p_user uuid) returns void
language plpgsql volatile security definer set search_path = public, auth as $$
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.admin_bin where user_id = p_user and purging_at is not null) then
    raise exception 'start deletion first';
  end if;
  if public.cv_file_count(p_user) > 0 then raise exception 'remove CV files before deleting the account'; end if;
  update public.admin_log set detail = null where target_user = p_user and action = 'bin';
  insert into public.admin_log (admin_id, action, target_user) values (auth.uid(), 'purge', p_user);
  perform set_config('app.deleting_account', 'on', true);
  delete from auth.users where id = p_user;
end $$;
revoke all on function public.admin_finish_purge(uuid) from public, anon;
grant execute on function public.admin_finish_purge(uuid) to authenticated;

-- What /admin's Bin section shows.
create function public.admin_list_bin() returns table (
  user_id uuid, email text, name text, reason text, binned_at timestamptz, purge_after timestamptz,
  purging_at timestamptz, binned_by_email text
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return query
    select b.user_id, u.email::text,
      nullif(btrim(coalesce(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', '')), ''),
      b.reason, b.binned_at, b.purge_after, b.purging_at, a.email::text
    from public.admin_bin b
      join auth.users u on u.id = b.user_id
      left join auth.users a on a.id = b.binned_by
    order by b.purge_after asc
    limit 500;
end $$;
revoke all on function public.admin_list_bin() from public, anon;
grant execute on function public.admin_list_bin() to authenticated;

-- The people list and the totals leave binned accounts out.
create or replace function public.admin_list_accounts(p_search text default null) returns table (
  user_id uuid, email text, name text, provider text, join_source text, created_at timestamptz,
  last_sign_in_at timestamptz, runs_used numeric, bonus integer, period_start timestamptz,
  cv_used integer, cv_bonus integer
)
language plpgsql stable security definer set search_path = public as $$
declare q text := nullif(btrim(coalesce(p_search, '')), '');
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return query
    select u.id, u.email::text,
      nullif(btrim(coalesce(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', '')), ''),
      u.raw_app_meta_data->>'provider', a.join_source, u.created_at, u.last_sign_in_at,
      case when a.hosted_ai_period_start >= date_trunc('month', now()) then a.hosted_ai_used else 0 end,
      a.hosted_ai_bonus, a.hosted_ai_period_start, a.free_cv_builds_used, a.free_cv_build_bonus
    from public.accounts a join auth.users u on u.id = a.user_id
    where not exists (select 1 from public.admin_bin b where b.user_id = a.user_id)
      and (q is null
       or u.email ilike '%' || replace(replace(q, '%', '\%'), '_', '\_') || '%'
       or coalesce(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', '') ilike '%' || replace(replace(q, '%', '\%'), '_', '\_') || '%')
    order by u.created_at desc
    limit 200;
end $$;

create or replace function public.admin_summary() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  return jsonb_build_object(
    'accounts', (select count(*) from public.accounts a where not exists (select 1 from public.admin_bin b where b.user_id = a.user_id)),
    'with_credits', (select count(*) from public.accounts a where (hosted_ai_bonus > 0 or free_cv_build_bonus > 0)
      and not exists (select 1 from public.admin_bin b where b.user_id = a.user_id)),
    'sources', coalesce((select jsonb_object_agg(join_source, n) from (
      select join_source, count(*) n from public.accounts a where join_source is not null
        and not exists (select 1 from public.admin_bin b where b.user_id = a.user_id) group by 1) s), '{}'),
    'calls_today', coalesce((select calls from public.hosted_ai_days where day = current_date), 0),
    'calls_month', coalesce((select sum(calls) from public.hosted_ai_days where day >= date_trunc('month', now())::date), 0),
    'paused', public.hosted_ai_paused(),
    'binned', (select count(*) from public.admin_bin)
  );
end $$;
