/** Beta invites and group links, against LOCAL Supabase only. */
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
/** A new account; `meta` is its sign-up data, as an email sign-up sends it. */
const user = (id: string, email: string, meta = "{}", age = "0 seconds") => `insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, raw_app_meta_data, created_at, updated_at)
  values ('${id}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', '${email}', '${meta}', '{}', now() - interval '${age}', now());`;
const bonus = (id: string) => `select hosted_ai_bonus || '|' || free_cv_build_bonus || '|' || coalesce(join_source, '-') from public.accounts where user_id = '${id}';`;

function run(body: (v: { boss: string; tag: string }) => string) {
  const boss = randomUUID();
  const tag = randomUUID().slice(0, 6);
  const r = spawnSync("psql", [DB, "-At", "-q"], { encoding: "utf8", input: `\\set ON_ERROR_ROLLBACK on
    begin;
    ${user(boss, `boss-${tag}@example.test`)}
    insert into public.app_admins (user_id) values ('${boss}');
    ${body({ boss, tag })}
    rollback;` });
  return { out: r.stdout.split("\n").filter(Boolean), errors: r.stderr };
}

describe("group links", () => {
  it("give their bonus and group to new accounts, once each, up to the use limit", () => {
    const [a, b, c] = [randomUUID(), randomUUID(), randomUUID()];
    const { out, errors } = run(({ boss, tag }) => `
      ${as(boss, `select public.admin_save_group_link('PM Group ${tag}', 5, 1, 2, true)`)}
      ${user(a, `a-${tag}@example.test`, `{"invite_code":"pm-group-${tag}"}`)}
      ${user(b, `b-${tag}@example.test`, `{"invite_code":"pm-group-${tag}"}`)}
      ${user(c, `c-${tag}@example.test`, `{"invite_code":"pm-group-${tag}"}`)}
      ${bonus(a)} ${bonus(b)} ${bonus(c)}
      select uses from public.invite_links where code = 'pm-group-${tag}';`);
    expect(errors).toBe("");
    const tag = out[0].split("|")[2].replace("pm-group-", "");
    expect(out).toEqual([`5|1|pm-group-${tag}`, `5|1|pm-group-${tag}`, "0|0|-", "2"]);
  });

  it("give nothing when turned off, or to an account older than a day, or a second time", () => {
    const [a, old] = [randomUUID(), randomUUID()];
    const { out } = run(({ boss, tag }) => `
      ${as(boss, `select public.admin_save_group_link('g-${tag}', 5, 1, 10, true)`)}
      ${as(boss, `select public.admin_save_group_link('h-${tag}', 3, 0, 10, false)`)}
      ${user(old, `old-${tag}@example.test`, "{}", "3 days")}
      ${as(old, `select public.redeem_invite('g-${tag}')`)}
      ${user(a, `a-${tag}@example.test`, `{"invite_code":"h-${tag}"}`)}
      ${bonus(a)}
      ${as(a, `select public.redeem_invite('g-${tag}')`)}
      ${as(a, `select public.redeem_invite('g-${tag}')`)}
      ${bonus(a)}`);
    expect(out[0]).toBe("f"); // the old account
    expect(out[1]).toBe("0|0|-"); // the link that is off
    expect(out.slice(2)).toEqual(["t", "f", expect.stringMatching(/^5\|1\|g-/)]);
  });
});

describe("personal invites", () => {
  it("are made per email, skip accounts that exist, reuse an unused invite, and are used once", () => {
    const [a, b] = [randomUUID(), randomUUID()];
    const { out, errors } = run(({ boss, tag }) => `
      ${as(boss, `select email || '|' || status from public.admin_create_invites(array['New-${tag}@Example.test', 'boss-${tag}@example.test', 'not-an-email'], 'Wave 3', 3, 0)`)}
      ${as(boss, `select status from public.admin_create_invites(array['new-${tag}@example.test'], null, 3, 0)`)}
      ${user(a, `new-${tag}@example.test`)}
      ${as(a, `select public.redeem_invite((select code from public.invite_links where email = 'new-${tag}@example.test'))`)}`.replace(
        `${as(a, `select public.redeem_invite((select code from public.invite_links where email = 'new-${tag}@example.test'))`)}`,
        `create temp table c on commit drop as select code from public.invite_links where email = 'new-${tag}@example.test';
         grant select on c to authenticated;
         ${as(a, "select public.redeem_invite((select code from c))")}
         ${bonus(a)}
         select (email is null) || '|' || uses from public.invite_links where code = (select code from c);
         ${user(b, `other-${tag}@example.test`)}
         ${as(b, "select public.redeem_invite((select code from c))")}`));
    expect(errors).toBe("");
    const tag = out[0].split("@")[0].replace("new-", "");
    expect(out).toEqual([
      `new-${tag}@example.test|new`, `boss-${tag}@example.test|has_account`, "not-an-email|bad_email",
      "pending", "t", "3|0|wave-3", "true|1", "f",
    ]);
  });

  it("can be revoked before use, and the list shows each state without kept emails", () => {
    const { out } = run(({ boss, tag }) => `
      ${as(boss, `select count(*) from public.admin_create_invites(array['x-${tag}@example.test', 'y-${tag}@example.test'], null, 5, 1)`)}
      ${as(boss, `select public.admin_revoke_invite((select id from public.invite_links where email = 'x-${tag}@example.test'))`)}`.replace(
        `${as(boss, `select public.admin_revoke_invite((select id from public.invite_links where email = 'x-${tag}@example.test'))`)}`,
        `create temp table r on commit drop as select id from public.invite_links where email = 'x-${tag}@example.test';
         grant select on r to authenticated;
         ${as(boss, "select public.admin_revoke_invite((select id from r))")}
         ${as(boss, `select p->>'state' || '|' || coalesce(p->>'email', '-') from jsonb_array_elements(public.admin_list_invites()->'personal') p where p->>'id' = (select id::text from r)`)}`));
    expect(out.at(-1)).toBe("revoked|-");
  });

  it("refuse anyone who is not an admin, and bad input", () => {
    const plain = randomUUID();
    const { errors } = run(({ boss }) => `
      ${user(plain, `plain-${plain.slice(0, 6)}@example.test`)}
      ${as(plain, tryIt("public.admin_create_invites(array['a@b.co'], null, 5, 1)"))}
      ${as(plain, tryIt("public.admin_save_group_link('g', 5, 1, 10, true)"))}
      ${as(plain, tryIt("public.admin_list_invites()"))}
      ${as(boss, tryIt("public.admin_create_invites(array['a@b.co'], null, 50, 1)"))}
      ${as(boss, tryIt("public.admin_save_group_link('', 5, 1, 10, true)"))}
      ${as(boss, tryIt("public.admin_save_group_link('g', 5, 1, 0, true)"))}
      set local role anon; ${tryIt("public.redeem_invite('g')")} reset role;
      set local role anon; select count(*) from public.invite_links; reset role;`);
    const notices = errors.split("\n").filter((l) => l.includes("refused") || l.includes("permission denied"));
    expect(notices.map((l) => l.replace(/^.*?(refused: |ERROR:  )/, ""))).toEqual([
      "not allowed", "not allowed", "not allowed", "bonus out of range", "name the group", "use limit out of range",
      "permission denied for function redeem_invite", "permission denied for table invite_links",
    ]);
  });
});

describe("No CV yet filter", () => {
  it("lists accounts with no CV and no profile, and not those with one", () => {
    const [a, b] = [randomUUID(), randomUUID()];
    const { out, errors } = run(({ boss, tag }) => `
      ${user(a, `nocv-${tag}@example.test`)}
      ${user(b, `hascv-${tag}@example.test`)}
      insert into public.profile_versions (user_id, version, status, data) values ('${b}', 1, 'draft', '{}');
      ${as(boss, `select string_agg(split_part(r->>'email', '-', 1), ',' order by r->>'email') from jsonb_array_elements(public.admin_list_people('{"act":"no_cv","q":"-${tag}@"}')->'rows') r`)}`);
    expect(errors).toBe("");
    expect(out).toEqual(["boss,nocv"]); // the admin account made for the test has no CV either
  });
});

describe("resending", () => {
  it("returns an unused invite's own bonus and expiry, not the new ones", () => {
    const { out } = run(({ boss, tag }) => `
      ${as(boss, `select count(*) from public.admin_create_invites(array['r-${tag}@example.test'], null, 2, 0)`)}
      ${as(boss, `select status || '|' || bonus_runs || '|' || bonus_cv || '|' || (expires_at > now() + interval '29 days') from public.admin_create_invites(array['r-${tag}@example.test'], null, 9, 3)`)}`);
    expect(out).toEqual(["1", "pending|2|0|true"]);
  });
});

describe("first names from a CSV", () => {
  it("keeps a first name with the invite, gives it back on a resend, and drops it with the email", () => {
    const a = randomUUID();
    const { out, errors } = run(({ boss, tag }) => `
      ${as(boss, `select email || '|' || coalesce(first_name, '-') from public.admin_create_invites(array['n1-${tag}@example.test', 'n2-${tag}@example.test', 'n3-${tag}@example.test'], array['Ana', 'x<b>', null], null, 5, 1)`)}
      ${as(boss, `select status || '|' || first_name from public.admin_create_invites(array['n3-${tag}@example.test'], array['Sam'], null, 5, 1)`)}
      ${as(boss, `select count(*) from public.admin_create_invites(array['n4-${tag}@example.test'], null, 5, 1)`)}
      ${user(a, `n1-${tag}@example.test`)}
      create temp table c on commit drop as select code from public.invite_links where email = 'n1-${tag}@example.test';
      grant select on c to authenticated;
      ${as(a, "select public.redeem_invite((select code from c))")}
      select coalesce(first_name, '-') || '|' || coalesce(email, '-') from public.invite_links where code = (select code from c);`);
    expect(errors).toBe("");
    const tag = out[0].split("@")[0].replace("n1-", "");
    expect(out).toEqual([
      `n1-${tag}@example.test|Ana`, `n2-${tag}@example.test|-`, `n3-${tag}@example.test|-`,
      "pending|Sam", "1", "t", "-|-",
    ]);
  });

  it("takes up to 100 at a time", () => {
    const { errors, out } = run(({ boss, tag }) => `
      ${as(boss, `select count(*) from public.admin_create_invites(array(select 'b' || g || '-${tag}@example.test' from generate_series(1, 100) g), null, null, 5, 1)`)}
      ${as(boss, tryIt(`public.admin_create_invites(array(select 'c' || g || '-${tag}@example.test' from generate_series(1, 101) g), null, null, 5, 1)`))}`);
    expect(out[0]).toBe("100");
    expect(errors).toContain("refused: at most 100 emails at a time");
  });
});
