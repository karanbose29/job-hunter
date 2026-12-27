/** The pause switch, extra free CV builds and the change log on /admin, against LOCAL Supabase only. */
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

const sql = (q: string) => execFileSync("psql", [DB, "-At", "-v", "ON_ERROR_STOP=1", "-c", q]).toString().trim();
const lines = (out: string) => out.split("\n").filter((l) => l && !/^(BEGIN|ROLLBACK|UPDATE \d+|INSERT 0 \d+|DELETE \d+)$/.test(l));

type U = { client: SupabaseClient; userId: string; email: string };
async function makeUser(): Promise<U> {
  const email = `controls-${randomUUID()}@example.test`;
  const password = randomUUID();
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const client = newClient();
  const s = await client.auth.signInWithPassword({ email, password });
  if (s.error) throw s.error;
  return { client, userId: data.user.id, email };
}

/** Run statements in a transaction that is rolled back, with a cron secret and a fresh agreed account. */
function inRollback(body: (secret: string, id: string) => string): string[] {
  const id = randomUUID();
  const secret = randomUUID() + randomUUID();
  // Through stdin, so each statement runs on its own and an expected error does not stop the rest.
  return lines(execFileSync("psql", [DB, "-At", "-q"], { stdio: ["pipe", "pipe", "pipe"], input: `begin;
    insert into public.alert_cron_keys (key_hash) values (extensions.digest('${secret}', 'sha256'));
    delete from public.hosted_ai_days where day = current_date;
    insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, raw_app_meta_data, created_at, updated_at)
      values ('${id}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ctl-${id}@example.test', '{}', '{"provider":"email"}', now(), now());
    update public.accounts set hosted_ai_agreed_at = now(), hosted_ai_agreed_providers = array['gemini'] where user_id = '${id}';
    ${body(secret, id)}
    rollback;` }).toString());
}

describe("admin controls", () => {
  let boss: U;
  beforeAll(async () => {
    boss = await makeUser();
    sql(`insert into public.app_admins (user_id) values ('${boss.userId}')`);
  });
  afterAll(() => { sql(`update public.app_settings set hosted_ai_paused = false`); });

  it("are refused to everyone who is not an admin, and the settings cannot be read or written directly", async () => {
    const u = await makeUser();
    expect((await u.client.rpc("admin_set_ai_paused", { p_paused: true })).error).not.toBeNull();
    expect((await u.client.rpc("admin_change_cv_bonus", { p_user: u.userId, p_delta: 1 })).error).not.toBeNull();
    expect((await u.client.rpc("admin_list_log", { p_limit: 10 })).error).not.toBeNull();
    expect((await u.client.rpc("hosted_ai_paused")).error).not.toBeNull();
    expect((await u.client.from("app_settings").select("*")).error).not.toBeNull();
    await u.client.from("accounts").update({ free_cv_build_bonus: 20 }).eq("user_id", u.userId);
    expect(sql(`select free_cv_build_bonus from public.accounts where user_id = '${u.userId}'`)).toBe("0");
    expect(sql(`select hosted_ai_paused from public.app_settings`)).toBe("f");
  });

  it("give and take back 1 CV build at a time, 0 to 20, list it, and log it with names", async () => {
    const u = await makeUser();
    const change = (d: number) => boss.client.rpc("admin_change_cv_bonus", { p_user: u.userId, p_delta: d });
    expect((await change(1)).data).toBe(1);
    expect((await change(1)).data).toBe(2);
    expect((await change(-1)).data).toBe(1);
    expect((await change(5)).error).not.toBeNull();
    sql(`update public.accounts set free_cv_build_bonus = 20 where user_id = '${u.userId}'`);
    expect((await change(1)).data).toBe(20);

    const found = (await boss.client.rpc("admin_list_accounts", { p_search: u.email })).data as { user_id: string; cv_used: number; cv_bonus: number }[];
    expect(found).toEqual([expect.objectContaining({ user_id: u.userId, cv_used: 0, cv_bonus: 20 })]);

    // Other test files write to the same log at the same time, so read past them and keep this user's rows.
    const all = (await boss.client.rpc("admin_list_log", { p_limit: 200 })).data as { action: string; amount: number; admin_email: string; target_email: string }[];
    const log = all.filter((r) => r.target_email === u.email);
    expect(log.map((r) => r.amount)).toEqual([1, -1, 1, 1]);
    expect(log[0]).toMatchObject({ action: "cv_bonus", admin_email: boss.email, target_email: u.email });
  });

  it("pause and resume Job Hunter's AI, show it in the summary, and log it", async () => {
    expect((await boss.client.rpc("admin_set_ai_paused", { p_paused: true })).data).toBe(true);
    expect(((await boss.client.rpc("admin_summary")).data as { paused: boolean }).paused).toBe(true);
    expect((await boss.client.rpc("admin_set_ai_paused", { p_paused: false })).data).toBe(false);
    expect(((await boss.client.rpc("admin_summary")).data as { paused: boolean }).paused).toBe(false);
    // As above: other test files write to this log too, so keep this admin's newest two rows.
    const all = (await boss.client.rpc("admin_list_log", { p_limit: 200 })).data as { action: string; admin_email: string; target_email: string | null }[];
    const log = all.filter((r) => r.admin_email === boss.email).slice(0, 2);
    expect(log).toEqual([expect.objectContaining({ action: "resume", target_email: null }), expect.objectContaining({ action: "pause" })]);
  });
});

describe("on Job Hunter's AI", () => {
  it("a pause refuses Prepare runs and free CV builds without using them, until it is lifted", () => {
    const out = inRollback((secret, id) => `
      update public.app_settings set hosted_ai_paused = true;
      select (public.hosted_claim_run('${secret}', '${id}', 1)) ->> 'reason';
      savepoint s; select public.consume_free_cv_build('${secret}', '${id}'); rollback to savepoint s;
      select hosted_ai_used || '|' || free_cv_builds_used || '|' || coalesce((select calls from public.hosted_ai_days where day = current_date), 0) from public.accounts where user_id = '${id}';
      update public.app_settings set hosted_ai_paused = false;
      select (public.hosted_claim_run('${secret}', '${id}', 1)) ->> 'ok';
      select public.consume_free_cv_build('${secret}', '${id}');`);
    // The CV build raises 'hosted ai busy' (on stderr), so nothing prints for it.
    expect(out).toEqual(["paused", "0.00|0|0", "true", "t"]);
  });

  it("extra CV builds add free builds, and only those", () => {
    const out = inRollback((secret, id) => `
      select public.consume_free_cv_build('${secret}', '${id}');
      select public.consume_free_cv_build('${secret}', '${id}');
      update public.accounts set free_cv_build_bonus = 2 where user_id = '${id}';
      select public.consume_free_cv_build('${secret}', '${id}');
      select public.consume_free_cv_build('${secret}', '${id}');
      select public.consume_free_cv_build('${secret}', '${id}');`);
    expect(out).toEqual(["t", "f", "t", "t", "f"]);
  });
});
