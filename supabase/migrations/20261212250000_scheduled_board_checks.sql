-- Scheduled re-checks of followed job boards, so new postings (and their matches) appear
-- without the candidate pressing "Check now", and alert digests can include them.
--
-- Like the alert sender, the scheduled run has only the public key and the cron secret
-- (alert_cron_keys). It claims boards due for a daily check, then records results through the
-- same functions a candidate's own check uses, acting as the board's owner for that one call.

-- Run the rest of this transaction as p_user, for functions that read auth.uid().
create function public.cron_act_as(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('request.jwt.claim.sub', p_user::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
end $$;
revoke all on function public.cron_act_as(uuid) from public, anon, authenticated;

-- Claim up to p_limit boards not checked (or, if never checked, not added) in the last 20 hours,
-- least recently checked first. Claiming
-- sets the check time, so a repeated or overlapping run skips them, and a candidate's own check
-- within 10 minutes is refused as usual.
create function public.cron_claim_board_checks(p_secret text, p_limit int default 20)
returns table (source_id uuid, provider public.job_board_provider, board text, company text)
language plpgsql security definer set search_path = public as $$
begin
  if not public.alert_cron_ok(p_secret) then raise exception 'not allowed'; end if;
  return query
  with due as (
    select s.id from public.job_sources s
    where coalesce(s.last_checked_at, s.created_at) < now() - interval '20 hours'
      and not exists (select 1 from public.account_deletions z where z.user_id = s.user_id)
    order by coalesce(s.last_checked_at, s.created_at), s.id
    limit least(greatest(p_limit, 0), 100)
    for update skip locked
  )
  update public.job_sources s set last_checked_at = now(), check_open = true
    from due where s.id = due.id
    returning s.id, s.provider, s.board, s.company;
end $$;
revoke all on function public.cron_claim_board_checks(text, int) from public, authenticated;
grant execute on function public.cron_claim_board_checks(text, int) to anon;

create function public.cron_owner_of(p_source uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select user_id from public.job_sources where id = p_source;
$$;
revoke all on function public.cron_owner_of(uuid) from public, anon, authenticated;

create function public.cron_record_board_fetch(p_secret text, p_source uuid, p_postings jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  if not public.alert_cron_ok(p_secret) then raise exception 'not allowed'; end if;
  uid := public.cron_owner_of(p_source);
  if uid is null then raise exception 'source not found'; end if;
  perform public.cron_act_as(uid);
  return public.record_source_fetch(p_source, p_postings);
end $$;
revoke all on function public.cron_record_board_fetch(text, uuid, jsonb) from public, authenticated;
grant execute on function public.cron_record_board_fetch(text, uuid, jsonb) to anon;

create function public.cron_record_board_failure(p_secret text, p_source uuid, p_status text, p_error text)
returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  if not public.alert_cron_ok(p_secret) then raise exception 'not allowed'; end if;
  uid := public.cron_owner_of(p_source);
  if uid is null then raise exception 'source not found'; end if;
  perform public.cron_act_as(uid);
  perform public.record_source_failure(p_source, p_status, p_error);
end $$;
revoke all on function public.cron_record_board_failure(text, uuid, text, text) from public, authenticated;
grant execute on function public.cron_record_board_failure(text, uuid, text, text) to anon;

-- What matching needs for one board's owner: their latest approved profile and preferences, and
-- that board's postings not yet matched against it (at most 500). Nothing if no approved profile.
create function public.cron_match_inputs(p_secret text, p_source uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid; pv public.profile_versions;
begin
  if not public.alert_cron_ok(p_secret) then raise exception 'not allowed'; end if;
  uid := public.cron_owner_of(p_source);
  if uid is null then raise exception 'source not found'; end if;
  select * into pv from public.profile_versions where user_id = uid and status = 'approved' order by version desc limit 1;
  if pv.id is null then return null; end if;
  return jsonb_build_object(
    'profile_version', pv.id, 'data', pv.data, 'preferences', coalesce(pv.preferences, '{}'::jsonb),
    'postings', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'title', f.title, 'location', f.location, 'workplace', f.workplace, 'compensation', f.compensation))
      from (select * from public.found_jobs where source_id = p_source and (match_profile_version is null or match_profile_version <> pv.id) order by id limit 500) f), '[]'::jsonb));
end $$;
revoke all on function public.cron_match_inputs(text, uuid) from public, authenticated;
grant execute on function public.cron_match_inputs(text, uuid) to anon;

create function public.cron_record_matches(p_secret text, p_source uuid, p_profile_version uuid, p_items jsonb)
returns integer
language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  if not public.alert_cron_ok(p_secret) then raise exception 'not allowed'; end if;
  uid := public.cron_owner_of(p_source);
  if uid is null then raise exception 'source not found'; end if;
  -- Only postings from this board.
  if exists (select 1 from jsonb_array_elements(p_items) i
             where not exists (select 1 from public.found_jobs f where f.id = (i.value->>'id')::uuid and f.source_id = p_source)) then
    raise exception 'posting not on this board';
  end if;
  perform public.cron_act_as(uid);
  return public.record_matches(p_profile_version, p_items);
end $$;
revoke all on function public.cron_record_matches(text, uuid, uuid, jsonb) from public, authenticated;
grant execute on function public.cron_record_matches(text, uuid, uuid, jsonb) to anon;
