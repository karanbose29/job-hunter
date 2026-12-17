/** The /admin people table, its filters, page sizes and bulk changes, against LOCAL Supabase only. */
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const E = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m![1], m![2]]));
if (!E.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1")) throw new Error("Integration tests only run against local Supabase.");
const DB = E.SUPABASE_TEST_DB_URL;
if (!DB?.includes("@127.0.0.1")) throw new Error("SUPABASE_TEST_DB_URL must point at local Supabase.");
const admin = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });
const newClient = () => createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
const sql = (q: string) => execFileSync("psql", [DB, "-At", "-q", "-v", "ON_ERROR_STOP=1", "-c", q]).toString().trim();

type U = { client: SupabaseClient; userId: string };
async function makeUser(tag: string): Promise<U> {
  const email = `console-${tag}-${randomUUID()}@example.test`;
  const password = randomUUID();
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const client = newClient();
  const s = await client.auth.signInWithPassword({ email, password });
  if (s.error) throw s.error;
  return { client, userId: data.user.id };
}

// A batch label no other test or seed uses, so every filter below sees only these people.
const BATCH = `T${randomUUID().slice(0, 8)}`;
const LOC = `Testcity ${randomUUID().slice(0, 6)}`;

describe("admin console", () => {
  let boss: U, plain: U;
  const people: U[] = [];
  beforeAll(async () => {
    boss = await makeUser("boss");
    plain = await makeUser("plain");
    sql(`insert into public.app_admins (user_id) values ('${boss.userId}')`);
    for (let i = 0; i < 30; i++) people.push(await makeUser(`p${i}`));
    const ids = people.map((p) => `'${p.userId}'`).join(",");
    sql(`update public.accounts set admin_batch = '${BATCH}' where user_id in (${ids})`);
    // Ten of them have an approved profile in LOC with 4 years and a target role; one of those is at the runs limit.
    sql(`insert into public.profile_versions (user_id, version, status, data, preferences, approved_at)
      select user_id, 1, 'approved', jsonb_build_object('full_name', 'Test', 'location', '${LOC}', 'years_experience', 4, 'skills', '[]'::jsonb, 'facts', '[]'::jsonb),
        jsonb_build_object('desired_roles', 'Test analyst, Other'), now()
      from (select unnest(array[${people.slice(0, 10).map((p) => `'${p.userId}'::uuid`).join(",")}]) as user_id) t`);
    sql(`update public.accounts set hosted_ai_bonus = 98 where user_id = '${people[0].userId}'`);
  }, 120_000);
  afterAll(async () => {
    for (const u of [boss, plain, ...people]) if (u) await admin.auth.admin.deleteUser(u.userId);
  });

  const list = (filter: object, per = 25, page = 1, sort = "joined") =>
    boss.client.rpc("admin_list_people", { p_filter: filter, p_sort: sort, p_page: page, p_per: per });

  it("refuses anyone who is not an admin", async () => {
    for (const [fn, args] of [
      ["admin_list_people", { p_filter: {} }],
      ["admin_people_facets", {}],
      ["admin_person", { p_user: people[0].userId }],
      ["admin_bulk_adjust", { p_users: [people[0].userId], p_filter: null, p_runs: 5, p_cv: 0, p_note: null, p_expect: 1 }],
      ["admin_set_batch", { p_users: [people[0].userId], p_filter: null, p_batch: "x", p_expect: 1 }],
    ] as const) {
      const { error } = await plain.client.rpc(fn, args);
      expect(error?.message, fn).toMatch(/not allowed/);
    }
    expect(sql(`select hosted_ai_bonus from public.accounts where user_id = '${people[0].userId}'`)).toBe("98");
  });

  it("filters by batch, location, experience and role, and pages at 25, 50 and 100", async () => {
    const a = (await list({ batch: BATCH }, 25)).data;
    expect(a.total).toBe(30);
    expect(a.rows).toHaveLength(25);
    expect((await list({ batch: BATCH }, 25, 2)).data.rows).toHaveLength(5);
    expect((await list({ batch: BATCH }, 50)).data.rows).toHaveLength(30);
    expect((await list({ batch: BATCH }, 100)).data.per).toBe(100);
    expect((await list({ batch: BATCH }, 30)).data.per).toBe(50);
    expect((await list({ batch: BATCH, loc: LOC.toLowerCase() })).data.total).toBe(10);
    expect((await list({ batch: BATCH, exp: "3-5" })).data.total).toBe(10);
    expect((await list({ batch: BATCH, exp: "none" })).data.total).toBe(20);
    expect((await list({ batch: BATCH, role: "test analyst" })).data.total).toBe(10);
    expect((await list({ batch: BATCH, loc: "-" })).data.total).toBe(20);
    const row = (await list({ batch: BATCH, loc: LOC.toLowerCase() }, 25, 1, "runs")).data.rows[0];
    expect(row).toMatchObject({ location: LOC, years: 4, role: "Test analyst", batch: BATCH });
    expect(JSON.stringify(row)).not.toMatch(/facts|skills|cv_text/);
  });

  it("gives credits to the people named, within each person's limit, as one log line", async () => {
    const two = [people[0].userId, people[1].userId];
    const { data, error } = await boss.client.rpc("admin_bulk_adjust", { p_users: two, p_filter: null, p_runs: 5, p_cv: 0, p_note: "test", p_expect: 2 });
    expect(error).toBeNull();
    expect(data).toEqual({ people: 2, runs: 7, cv: 0, capped: 1 });
    expect(sql(`select hosted_ai_bonus from public.accounts where user_id = '${people[0].userId}'`)).toBe("100");
    // Other test files write to the same log at the same time, so look only at this admin's lines.
    const log = ((await boss.client.rpc("admin_list_log", { p_limit: 200 })).data as { action: string; amount: number; admin_email: string; target_email: string | null }[])
      .filter((r) => r.admin_email?.startsWith("console-boss-"));
    expect(log[0]).toMatchObject({ action: "bulk_credits", amount: 2 });
    expect(log.some((r) => r.action === "bonus")).toBe(false);
    const person = (await boss.client.rpc("admin_person", { p_user: people[1].userId })).data;
    expect(person.history[0]).toMatchObject({ action: "bonus", amount: 5 });
  });

  it("changes everyone matching a filter only if the confirmed number still matches", async () => {
    const filter = { batch: BATCH, exp: "none" };
    const wrong = await boss.client.rpc("admin_bulk_adjust", { p_users: null, p_filter: filter, p_runs: 0, p_cv: 1, p_note: null, p_expect: 19 });
    expect(wrong.error?.message).toMatch(/count changed: 20/);
    expect(sql(`select count(*) from public.accounts where admin_batch = '${BATCH}' and free_cv_build_bonus > 0`)).toBe("0");
    const ok = await boss.client.rpc("admin_bulk_adjust", { p_users: null, p_filter: filter, p_runs: 0, p_cv: 1, p_note: null, p_expect: 20 });
    expect(ok.data).toMatchObject({ people: 20, cv: 20 });
    expect(sql(`select count(*) from public.accounts where admin_batch = '${BATCH}' and free_cv_build_bonus = 1`)).toBe("20");
    const both = await boss.client.rpc("admin_bulk_adjust", { p_users: [people[0].userId], p_filter: filter, p_runs: 1, p_cv: 0, p_note: null, p_expect: 1 });
    expect(both.error).toBeTruthy();
  });

  it("sets and clears batches, one person or many", async () => {
    const one = await boss.client.rpc("admin_set_batch", { p_users: [people[29].userId], p_filter: null, p_batch: `${BATCH}b`, p_expect: 1 });
    expect(one.data).toBe(1);
    expect((await list({ batch: BATCH })).data.total).toBe(29);
    const bad = await boss.client.rpc("admin_set_batch", { p_users: [people[29].userId], p_filter: null, p_batch: "<script>", p_expect: 1 });
    expect(bad.error?.message).toMatch(/bad batch label/);
    const cleared = await boss.client.rpc("admin_set_batch", { p_users: null, p_filter: { batch: `${BATCH}b` }, p_batch: "", p_expect: 1 });
    expect(cleared.data).toBe(1);
    expect(sql(`select coalesce(admin_batch, 'none') from public.accounts where user_id = '${people[29].userId}'`)).toBe("none");
    const facets = (await boss.client.rpc("admin_people_facets")).data;
    expect(facets.batches).toContainEqual({ value: BATCH, n: 29 });
  });
});
