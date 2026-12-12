-- Record the outcome of trying a candidate's own AI key: when it last worked, or that the
-- provider rejected it. Candidates cannot update user_ai_connections directly, and production
-- has no service-role key, so the server records this with the cron secret, like
-- get_user_ai_secret. Safe to run twice.

create or replace function public.cron_record_ai_connection_check(
  p_secret text, p_user_id uuid, p_provider text, p_valid boolean
) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not public.alert_cron_ok(p_secret) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  update public.user_ai_connections
    set is_valid = p_valid,
        verified_at = case when p_valid then now() else verified_at end
    where user_id = p_user_id and provider = p_provider;
  return found;
end $$;
revoke all on function public.cron_record_ai_connection_check(text, uuid, text, boolean) from public, authenticated;
grant execute on function public.cron_record_ai_connection_check(text, uuid, text, boolean) to anon;
