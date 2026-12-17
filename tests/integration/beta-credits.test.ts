/** Beta join links and beta credits from /admin, against LOCAL Supabase only. */
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";

const E = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m![1], m![2]]));
if (!E.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1")) throw new Error("Integration tests only run against local Supabase.");
const DB = E.SUPABASE_TEST_DB_URL;
if (!DB?.includes("@127.0.0.1")) throw new Error("SUPABASE_TEST_DB_URL must point at local Supabase.");
const admin = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });
const newClient = () => createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });

const sql = (q: string) => execFileSync("psql", [DB, "-At", "-v", "ON_ERROR_STOP=1", "-c", q]).toString().trim();
const lines = (out: string) => out.split("\n").filter((l) => l && !/^(BEGIN|ROLLBACK|UPDATE \d+|INSERT 0 \d+|DELETE \d+)$/.test(l));

type U = { client: SupabaseClient; userId: string; email: string };
async function makeUser(): Promise<U> {
  const email = `credits-${randomUUID()}@example.test`;
  const password = randomUUID();
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const client = newClient();
  const s = await client.auth.signInWithPassword({ email, password });
  if (s.error) throw s.error;
  return { client, userId: data.user.id, email };
}
const sourceOf = (userId: string) => sql(`select coalesce(join_source, '-') from public.accounts where user_id = '${userId}'`);

describe("join links", () => {
  it("keep the group of an email sign-up, tidied", async () => {
    const email = `joined-${randomUUID()}@example.test`;
    const { data, error } = await newClient().auth.signUp({ email, password: randomUUID(), options: { data: { join_source: "PM-Jobs Bengaluru!" } } });
    if (error) throw error;
    expect(sourceOf(data.user!.id)).toBe("pm-jobsbengaluru");
  });

  it("hand the group to a new Google or LinkedIn account once, and never to an old account", async () => {
    const fresh = await makeUser();
    expect((await fresh.client.rpc("claim_join_source", { p_source: "naukri-group" })).error).toBeNull();
    await fresh.client.rpc("claim_join_source", { p_source: "another-group" });
    expect(sourceOf(fresh.userId)).toBe("naukri-group");

    const old = await makeUser();
    sql(`update auth.users set created_at = now() - interval '2 days' where id = '${old.userId}'`);
    await old.client.rpc("claim_join_source", { p_source: "naukri-group" });
    expect(sourceOf(old.userId)).toBe("-");
  });

  it("cannot be set by writing to the account directly", async () => {
    const u = await makeUser();
    await u.client.from("accounts").update({ join_source: "fake", hosted_ai_bonus: 100 }).eq("user_id", u.userId);
    expect(sql(`select coalesce(join_source, '-') || '|' || hosted_ai_bonus from public.accounts where user_id = '${u.userId}'`)).toBe("-|0");
  });
});

describe("admin", () => {
  let boss: U;
  beforeAll(async () => {
    boss = await makeUser();
    sql(`insert into public.app_admins (user_id) values ('${boss.userId}')`);
  });

  it("is refused to everyone who is not an admin", async () => {
    const u = await makeUser();
    expect((await u.client.rpc("is_admin")).data).toBe(false);
    expect((await u.client.rpc("admin_list_accounts", { p_search: null })).error).not.toBeNull();
    expect((await u.client.rpc("admin_summary")).error).not.toBeNull();
    expect((await u.client.rpc("admin_change_bonus", { p_user: u.userId, p_delta: 5 })).error).not.toBeNull();
    for (const t of ["app_admins", "admin_log"]) expect((await u.client.from(t).select("*")).error, t).not.toBeNull();
    expect((await boss.client.rpc("is_admin")).data).toBe(true);
  });

  it("finds an account by email, gives and takes back 5 runs at a time, never below none, and logs it", async () => {
    const u = await makeUser();
    const found = (await boss.client.rpc("admin_list_accounts", { p_search: u.email.slice(0, 20).toUpperCase() })).data as { user_id: string; bonus: number; provider: string }[];
    expect(found.find((r) => r.user_id === u.userId)).toMatchObject({ bonus: 0, provider: "email" });
    // % and _ are typed text, not wildcards.
    expect((await boss.client.rpc("admin_list_accounts", { p_search: "%" })).data).toEqual([]);

    expect((await boss.client.rpc("admin_change_bonus", { p_user: u.userId, p_delta: 5 })).data).toBe(5);
    expect((await boss.client.rpc("admin_change_bonus", { p_user: u.userId, p_delta: 5 })).data).toBe(10);
    expect((await boss.client.rpc("admin_change_bonus", { p_user: u.userId, p_delta: -5 })).data).toBe(5);
    expect((await boss.client.rpc("admin_change_bonus", { p_user: u.userId, p_delta: -5 })).data).toBe(0);
    expect((await boss.client.rpc("admin_change_bonus", { p_user: u.userId, p_delta: -5 })).data).toBe(0);
    expect((await boss.client.rpc("admin_change_bonus", { p_user: u.userId, p_delta: 50 })).error).not.toBeNull();
    expect(sql(`select string_agg(amount::text, ',' order by id) from public.admin_log where target_user = '${u.userId}' and admin_id = '${boss.userId}'`)).toBe("5,5,-5,-5,-5");

    const summary = (await boss.client.rpc("admin_summary")).data as { accounts: number };
    expect(summary.accounts).toBeGreaterThan(1);
  });
});

describe("beta credits on Job Hunter's AI", () => {
  it("raise the candidate's monthly applications, and nothing else", () => {
    // In a rolled-back transaction, so the shared daily count other test files use is untouched.
    const id = randomUUID();
    const secret = randomUUID() + randomUUID();
    const claim = `select (public.hosted_claim_run('${secret}', '${id}', 1)) ->> 'ok'`;
    const out = lines(execFileSync("psql", [DB, "-At", "-v", "ON_ERROR_STOP=1", "-c", `begin;
      insert into public.alert_cron_keys (key_hash) values (extensions.digest('${secret}', 'sha256'));
      delete from public.hosted_ai_days where day = current_date;
      insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, raw_app_meta_data, created_at, updated_at)
        values ('${id}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'cap-${id}@example.test', '{}', '{"provider":"email"}', now(), now());
      update public.accounts set hosted_ai_agreed_at = now(), hosted_ai_agreed_providers = array['gemini'] where user_id = '${id}';
      ${Array(6).fill(claim).join(";\n")};
      update public.accounts set hosted_ai_bonus = 5 where user_id = '${id}';
      ${Array(6).fill(claim).join(";\n")};
      select (public.hosted_claim_run('${secret}', '${id}', 1)) ->> 'cap';
      rollback;`]).toString());
    // 5 allowed, then refused; with 5 credits, 5 more, then refused, and the cap reads 10.
    expect(out).toEqual(["true", "true", "true", "true", "true", "false", "true", "true", "true", "true", "true", "false", "10"]);
  });
});
