-- Custom credit amounts: an admin can give or take back any whole number of extra Prepare runs
-- (up to 100 held) and free CV builds (up to 20 held), with an optional note, in one step.
--
-- The limits per person are unchanged (accounts_hosted_ai_bonus_range, 0 to 100, and
-- accounts_free_cv_build_bonus_range, 0 to 20). A request past them gives what fits, and the log
-- records what was actually given, not what was asked. The shared daily and monthly limits on
-- Job Hunter's AI still apply to everyone.

create function public.admin_adjust_credits(p_user uuid, p_runs integer default 0, p_cv integer default 0, p_note text default null)
returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  n text := nullif(left(btrim(coalesce(p_note, '')), 200), '');
  r integer := coalesce(p_runs, 0);
  c integer := coalesce(p_cv, 0);
  old_runs integer; old_cv integer; new_runs integer; new_cv integer;
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if r not between -100 and 100 then raise exception 'runs must be between -100 and 100'; end if;
  if c not between -20 and 20 then raise exception 'CV builds must be between -20 and 20'; end if;
  if r = 0 and c = 0 then raise exception 'nothing to change'; end if;
  if public.deletion_pending(p_user) then raise exception 'account is being deleted'; end if;

  select hosted_ai_bonus, free_cv_build_bonus into old_runs, old_cv from public.accounts where user_id = p_user for update;
  if not found then raise exception 'account not found'; end if;
  new_runs := greatest(0, least(100, old_runs + r));
  new_cv := greatest(0, least(20, old_cv + c));
  update public.accounts set hosted_ai_bonus = new_runs, free_cv_build_bonus = new_cv where user_id = p_user;

  if new_runs <> old_runs then
    insert into public.admin_log (admin_id, action, target_user, amount, detail) values (auth.uid(), 'bonus', p_user, new_runs - old_runs, n);
  end if;
  if new_cv <> old_cv then
    insert into public.admin_log (admin_id, action, target_user, amount, detail) values (auth.uid(), 'cv_bonus', p_user, new_cv - old_cv, n);
  end if;
  return jsonb_build_object('runs', new_runs - old_runs, 'cv', new_cv - old_cv, 'bonus', new_runs, 'cv_bonus', new_cv);
end $$;
revoke all on function public.admin_adjust_credits(uuid, integer, integer, text) from public, anon;
grant execute on function public.admin_adjust_credits(uuid, integer, integer, text) to authenticated;

-- Deleting a binned account now also clears notes on its credit changes, not only the bin reason.
create or replace function public.admin_finish_purge(p_user uuid) returns void
language plpgsql volatile security definer set search_path = public, auth as $$
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.admin_bin where user_id = p_user and purging_at is not null) then
    raise exception 'start deletion first';
  end if;
  if public.cv_file_count(p_user) > 0 then raise exception 'remove CV files before deleting the account'; end if;
  update public.admin_log set detail = null where target_user = p_user;
  insert into public.admin_log (admin_id, action, target_user) values (auth.uid(), 'purge', p_user);
  perform set_config('app.deleting_account', 'on', true);
  delete from auth.users where id = p_user;
end $$;
