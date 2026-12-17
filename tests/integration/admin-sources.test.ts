/** /admin → Sources, against LOCAL Supabase only. */
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

const E = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m![1], m![2]]));
if (!E.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1")) throw new Error("Integration tests only run against local Supabase.");
const DB = E.SUPABASE_TEST_DB_URL;
if (!DB?.includes("@127.0.0.1")) throw new Error("SUPABASE_TEST_DB_URL must point at local Supabase.");

const as = (id: string, q: string) => `set local request.jwt.claims = '{"sub":"${id}","role":"authenticated"}'; set local role authenticated; ${q}; reset role;`;
const tryIt = (q: string) => `do $t$ begin perform ${q}; raise notice 'ran'; exception when others then raise notice 'refused: %', sqlerrm; end $t$;`;
const user = (id: string, email: string) => `insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, raw_app_meta_data, created_at, updated_at)
  values ('${id}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', '${email}', '{}', '{}', now(), now());`;
const SECRET = "s".repeat(40);

function run(body: (v: { boss: string; tag: string }) => string) {
  const boss = randomUUID();
  const tag = randomUUID().slice(0, 6);
  const r = spawnSync("psql", [DB, "-At", "-q"], { encoding: "utf8", input: `\\set ON_ERROR_ROLLBACK on
    begin;
    ${user(boss, `boss-${tag}@example.test`)}
    insert into public.app_admins (user_id) values ('${boss}');
    insert into public.alert_cron_keys (key_hash) values (extensions.digest('${SECRET}', 'sha256')) on conflict do nothing;
    ${body({ boss, tag })}
    rollback;` });
  return { out: r.stdout.split("\n").filter(Boolean), errors: r.stderr };
}

describe("catalog companies", () => {
  it("are added once, paused, resumed, and refused to non-admins", () => {
    const plain = randomUUID();
    const { out, errors } = run(({ boss, tag }) => `
      ${as(boss, `select public.admin_add_catalog_company('lever', 'zz-${tag}', 'Zed ${tag}') is not null`)}
      ${as(boss, tryIt(`public.admin_add_catalog_company('lever', 'ZZ-${tag}', 'Again')`))}
      ${as(boss, tryIt(`public.admin_add_catalog_company('workday', 'x', 'X')`))}
      ${as(boss, `select public.admin_set_catalog_active((select id from public.catalog_companies where board = 'zz-${tag}'), false)`)}
      select active from public.catalog_companies where board = 'zz-${tag}';
      ${user(plain, `plain-${tag}@example.test`)}
      ${as(plain, tryIt(`public.admin_add_catalog_company('lever', 'yy-${tag}', 'Y')`))}
      ${as(plain, tryIt("public.admin_sources('{}')"))}
      select string_agg(action, ',' order by id) from public.admin_log where admin_id = '${boss}';`);
    expect(out).toEqual(["t", "f", "catalog_add,catalog_pause"]);
    expect(errors).toContain("refused: already listed");
    expect(errors).toContain("refused: unknown provider");
    expect(errors.match(/refused: not allowed/g)).toHaveLength(2);
  });

  it("Sync now opens one check, refuses a second, and counts failures in a row until a good read", () => {
    const { out, errors } = run(({ boss, tag }) => `
      insert into public.catalog_companies (provider, board, company) values ('greenhouse', 'q-${tag}', 'Q');
      create temp table c on commit drop as select id from public.catalog_companies where board = 'q-${tag}';
      grant select on c to authenticated, anon;
      ${as(boss, "select company from public.admin_start_catalog_check((select id from c))")}
      ${as(boss, tryIt("public.admin_start_catalog_check((select id from c))"))}
      set local role anon;
      select public.cron_record_catalog_failure('${SECRET}', (select id from c), 'failed', 'Board answered 500');
      reset role;
      ${as(boss, "select count(*) from public.admin_start_catalog_check((select id from c))")}
      set local role anon;
      select public.cron_record_catalog_failure('${SECRET}', (select id from c), 'not_found', 'Gone');
      reset role;
      select fail_streak || '|' || last_status from public.catalog_companies where id = (select id from c);
      ${as(boss, "select count(*) from public.admin_start_catalog_check((select id from c))")}
      set local role anon;
      select (public.cron_record_catalog_fetch('${SECRET}', (select id from c), '[{"external_id":"1","title":"PM","company":"Q","url":"https://x.test/1"}]'))->>'listed';
      reset role;
      select fail_streak || '|' || last_status || '|' || last_found from public.catalog_companies where id = (select id from c);`);
    expect(out).toEqual(["Q", "1", "2|not_found", "1", "1", "0|ok|1"]);
    expect(errors).toContain("refused: check running");
  });
});

describe("admin_sources", () => {
  it("counts followed boards by company and feeds, with no feed addresses beyond the suggested ones", () => {
    const [a, b] = [randomUUID(), randomUUID()];
    const wwr = "https://weworkremotely.com/categories/remote-product-jobs.rss";
    const { out, errors } = run(({ boss, tag }) => `
      ${user(a, `a-${tag}@example.test`)} ${user(b, `b-${tag}@example.test`)}
      insert into public.job_sources (user_id, provider, board, company, last_status) values
        ('${a}', 'lever', 'fb-${tag}', 'Fb', 'ok'), ('${b}', 'lever', 'FB-${tag}', 'Fb Inc', 'failed');
      insert into public.job_sources (user_id, provider, board, company, feed_url) values
        ('${a}', 'rss', 'w-${tag}', 'WWR', '${wwr}'),
        ('${b}', 'rss', 'g-${tag}', 'Alert', 'https://www.google.com/alerts/feeds/123/secret-${tag}');
      create temp table r on commit drop as select 1;
      ${as(boss, `select (f->>'followers') || '|' || (f->>'failing') || '|' || (f->>'in_catalog') from jsonb_array_elements(public.admin_sources(array['${wwr}'])->'followed') f where f->>'board' = 'fb-${tag}'`)}
      ${as(boss, `select (c->>'followers')::int >= 1 from jsonb_array_elements(public.admin_sources(array['${wwr}'])->'channels') c`)}
      ${as(boss, `select (public.admin_sources(array['${wwr}'])->'own_feeds'->>'feeds')::int >= 1`)}
      ${as(boss, `select position('secret-${tag}' in public.admin_sources(array['${wwr}'])::text) = 0`)}`);
    expect(errors.replace(/.*NOTICE.*\n?/g, "")).toBe("");
    expect(out).toEqual(["2|1|false", "t", "t", "t"]);
  });
});
