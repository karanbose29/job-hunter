-- Fit % and pay kept with each found posting, so Jobs and Hunt can be sorted by them across every
-- page. The app works both out (src/lib/fit/assess.ts and parsePay in src/lib/fit/match.ts) when it
-- matches a posting, and stores them with the profile version it used. Pay is never converted
-- between currencies: postings in the candidate's own currency rank above the rest.

alter table public.found_jobs
  add column fit_pct smallint check (fit_pct between 0 and 100),
  add column pay_currency text check (char_length(pay_currency) <= 3),
  add column pay_year_max bigint check (pay_year_max >= 0),
  add column pay_home boolean,
  add column fit_profile_version uuid references public.profile_versions (id) on delete set null,
  -- Sort keys with no nulls, so pages can be read with a simple cursor. No fit % sorts last.
  add column fit_rank smallint generated always as (coalesce(fit_pct, -1)) stored,
  -- Pay in the candidate's currency, then pay in another currency (not converted), then no pay.
  add column pay_rank bigint generated always as (
    case when pay_year_max is null then 0
      when pay_home then 20000000000000 + least(pay_year_max, 9999999999999)
      else 10000000000000 + least(pay_year_max, 9999999999999) end) stored;

create index found_jobs_fit on public.found_jobs (user_id, fit_rank desc, first_seen_at desc, id desc);
create index found_jobs_pay on public.found_jobs (user_id, pay_rank desc, fit_rank desc, first_seen_at desc, id desc);

-- As before, plus fit and pay when the app sends them. A match recorded without them (the
-- scheduled board check) leaves fit to be worked out again on the candidate's next visit.
create or replace function public.record_matches(p_profile_version uuid, p_items jsonb)
returns integer
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
declare n integer;
begin
  if uid is null then raise exception 'not signed in'; end if;
  if not exists (select 1 from public.profile_versions where id = p_profile_version and user_id = uid and status = 'approved') then
    raise exception 'profile not found';
  end if;
  if jsonb_typeof(p_items) <> 'array' then raise exception 'items must be an array'; end if;
  if jsonb_array_length(p_items) > 500 then raise exception 'too many items'; end if;
  update public.found_jobs f set match = i.value->'match', match_level = i.value->>'level', match_profile_version = p_profile_version,
      fit_pct = case when i.value ? 'fit' then (i.value->>'fit')::smallint else f.fit_pct end,
      pay_currency = case when i.value ? 'fit' then left(i.value->>'pay_currency', 3) else f.pay_currency end,
      pay_year_max = case when i.value ? 'fit' then (i.value->>'pay_year_max')::bigint else f.pay_year_max end,
      pay_home = case when i.value ? 'fit' then (i.value->>'pay_home')::boolean else f.pay_home end,
      fit_profile_version = case when i.value ? 'fit' then p_profile_version end
    from jsonb_array_elements(p_items) i
    where f.id = (i.value->>'id')::uuid and f.user_id = uid;
  get diagnostics n = row_count;
  return n;
end $$;
