-- The landing page's match preview: open jobs on the company list for a visitor with no account.
-- Read only. Visitors cannot read the list themselves (no anon grant), so the server calls this
-- with the cron secret, behind its own rate limit. The visitor's roles and skills are only
-- compared with job ads; nothing about them is stored.
--
-- p_roles   lower-case role words, such as 'product manager'
-- p_cities  lower-case names of the visitor's city, such as {bengaluru,bangalore}; may be empty
-- p_skills  skills as written in the CV
-- Returns {total, postings}: at most 200 jobs in India or remote whose title has at least half the
-- words of a role, best first, each with the skills its ad mentions. The ad's text stays here.
create function public.preview_candidates(p_secret text, p_roles text[], p_cities text[], p_skills text[])
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare total integer;
declare postings jsonb;
begin
  if not public.alert_cron_ok(p_secret) then
    raise exception 'not allowed' using errcode = 'insufficient_privilege';
  end if;
  if coalesce(cardinality(p_roles), 0) > 5 or coalesce(cardinality(p_cities), 0) > 5 or coalesce(cardinality(p_skills), 0) > 40 then
    raise exception 'too many inputs';
  end if;
  select count(*) into total from public.catalog_jobs where gone_at is null;

  with near as (
    select j.id, j.company_id, j.first_seen_at,
      ' ' || regexp_replace(lower(j.title), '[^a-z0-9+#]+', ' ', 'g') || ' ' as title_words,
      coalesce(j.location, '') ~* '\y(india|bengaluru|bangalore|mumbai|pune|hyderabad|chennai|gurugram|gurgaon|noida|delhi|kolkata|ahmedabad|jaipur|kochi|coimbatore|indore|chandigarh)\y' as in_india,
      exists (select 1 from unnest(p_cities) c where strpos(lower(coalesce(j.location, '')), c) > 0) as own_city,
      (j.workplace = 'remote' or coalesce(j.location, '') ~* '\yremote\y') as remote
    from public.catalog_jobs j where j.gone_at is null
  ), ranked as (
    select n.*, (
      select max((select count(*) from unnest(string_to_array(r, ' ')) w where strpos(n.title_words, ' ' || w || ' ') > 0)::numeric
        / greatest(cardinality(string_to_array(r, ' ')), 1))
      from unnest(p_roles) r where r <> '') as fit
    from near n where n.in_india or n.remote
  ), best as (
    select * from ranked where fit >= 0.5
    order by fit desc, own_city desc, in_india desc, first_seen_at desc, id limit 200
  ), skills as materialized (
    select skill, n, k, lower(k) as low from (
      select skill, n, btrim(regexp_replace(skill, '[^[:alnum:]+#]+', ' ', 'g')) as k from unnest(p_skills) with ordinality u(skill, n)) x
    where k <> ''
  ), ads as materialized (
    select b.*, j.title, j.company, j.location, j.workplace, j.compensation, j.url, c.provider,
      ' ' || regexp_replace(concat_ws(' ', j.title, j.summary, j.details), '[^[:alnum:]+#]+', ' ', 'g') || ' ' as ad
    from best b join public.catalog_jobs j on j.id = b.id join public.catalog_companies c on c.id = b.company_id
  ), read as materialized (
    select a.*, lower(a.ad) as low_ad from ads a
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'title', r.title, 'company', r.company, 'location', r.location, 'workplace', r.workplace,
      'compensation', r.compensation, 'url', r.url, 'provider', r.provider,
      -- Whole words only, ignoring case and a plural "s"; one or two letters ("Go", "R") exactly as written.
      'skills', (select coalesce(jsonb_agg(s.skill order by s.n), '[]'::jsonb)
        from skills s where case when length(s.k) <= 2 then strpos(r.ad, ' ' || s.k || ' ') > 0
          else strpos(r.low_ad, ' ' || s.low || ' ') > 0 or strpos(r.low_ad, ' ' || s.low || 's ') > 0 end)
    ) order by r.fit desc, r.own_city desc, r.in_india desc, r.first_seen_at desc, r.id), '[]'::jsonb)
    into postings from read r;
  return jsonb_build_object('total', total, 'postings', postings);
end $$;
revoke all on function public.preview_candidates(text, text[], text[], text[]) from public, authenticated;
grant execute on function public.preview_candidates(text, text[], text[], text[]) to anon;
