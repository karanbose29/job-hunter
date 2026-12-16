/** The controlled beta: waiting list, codes, group links and admin approval, against LOCAL Supabase only. */
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";

const E = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m![1], m![2]]));
if (!E.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1")) throw new Error("Integration tests only run against local Supabase.");
const DB = E.SUPABASE_TEST_DB_URL;
if (!DB?.includes("@127.0.0.1")) throw new Error("SUPABASE_TEST_DB_URL must point at local Supabase.");
const admin = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });
const anon = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });

const sql = (q: string) => execFileSync("psql", [DB, "-At", "-v", "ON_ERROR_STOP=1", "-c", q]).toString().trim();
/**
 * Runs statements in one transaction that is always rolled back, so turning approval on here never
 * puts the accounts other test files create at the same time on the waiting list.
 */
const inRollback = (statements: string) =>
  execFileSync("psql", [DB, "-At", "-v", "ON_ERROR_STOP=1", "-c", `begin; ${statements}; rollback;`]).toString()
    .split("\n").filter((l) => l && !/^(BEGIN|ROLLBACK|UPDATE \d+|INSERT 0 \d+|DELETE \d+|SET)$/.test(l));

type U = { client: SupabaseClient; userId: string; email: string };
async function makeUser(): Promise<U> {
  const email = `beta-${randomUUID()}@example.test`;
  const password = randomUUID();
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const client = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  const s = await client.auth.signInWithPassword({ email, password });
  if (s.error) throw s.error;
  return { client, userId: data.user.id, email };
}
const setStatus = (u: U, status: string, how: string | null = null) =>
  sql(`update public.beta_access set status = '${status}', how = ${how ? `'${how}'` : "null"}, decided_at = null where user_id = '${u.userId}'`);
const accessOf = (u: U) => sql(`select status || '|' || coalesce(how, '-') || '|' || coalesce(join_source, '-') from public.beta_access where user_id = '${u.userId}'`);

/** A new account inserted straight into auth.users with approval on, inside a rolled-back transaction. */
const signUpWhileApprovalOn = (setup: string, email: string, meta: Record<string, string> = {}) => {
  const id = randomUUID();
  return inRollback(`
    update public.beta_settings set approval_required = true;
    ${setup};
    insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, raw_app_meta_data, created_at, updated_at)
      values ('${id}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', '${email}', '${JSON.stringify(meta)}'::jsonb, '{"provider":"email"}'::jsonb, now(), now());
    select status || '|' || coalesce(how, '-') || '|' || coalesce(join_source, '-') from public.beta_access where user_id = '${id}'`);
};

describe("beta sign-up", () => {
  it("approves everyone while approval is off", async () => {
    const u = await makeUser();
    expect(accessOf(u)).toBe("approved|open|-");
    expect(await anon.rpc("approval_required")).toMatchObject({ data: false, error: null });
  });

  it("puts a new account on the waiting list while approval is on, with its group link", () => {
    expect(signUpWhileApprovalOn("set local timezone = 'UTC'", `w-${randomUUID()}@example.test`, { join_source: "PM-Jobs Bengaluru!" })).toEqual(["waiting|-|pm-jobsbengaluru"]);
  });

  it("lets an invited email, whatever its case, straight in", () => {
    const email = `invited-${randomUUID()}@example.test`;
    expect(signUpWhileApprovalOn(`insert into public.beta_invites (email) values ('${email}')`, email.toUpperCase())).toEqual(["approved|invited_email|-"]);
  });

  it("lets a valid code straight in until its uses run out", () => {
    const code = `C${randomUUID().slice(0, 8).toUpperCase()}`;
    expect(signUpWhileApprovalOn(`insert into public.beta_codes (code, max_uses) values ('${code}', 1)`, `c-${randomUUID()}@example.test`, { invite_code: code.toLowerCase() }))
      .toEqual(["approved|code|-"]);
    expect(signUpWhileApprovalOn(`insert into public.beta_codes (code, max_uses, uses) values ('${code}', 1, 1)`, `c-${randomUUID()}@example.test`, { invite_code: code }))
      .toEqual(["waiting|-|-"]);
    expect(signUpWhileApprovalOn(`insert into public.beta_codes (code, expires_at) values ('${code}', now() - interval '1 day')`, `c-${randomUUID()}@example.test`, { invite_code: code }))
      .toEqual(["waiting|-|-"]);
  });
});

describe("while waiting", () => {
  it("records the group link once, saves role and city, and lets a code in later", async () => {
    const u = await makeUser();
    setStatus(u, "waiting");
    expect((await u.client.rpc("claim_join", { p_source: "naukri-group", p_code: null })).data).toEqual({ status: "waiting", code_ok: false });
    await u.client.rpc("claim_join", { p_source: "another-group", p_code: "NO-SUCH-CODE" });
    expect(accessOf(u)).toBe("waiting|-|naukri-group");

    expect((await u.client.rpc("save_join_details", { p_role: " Product manager ", p_city: "Bengaluru" })).error).toBeNull();
    expect((await u.client.from("beta_access").select("wanted_role, wanted_city").single()).data).toEqual({ wanted_role: "Product manager", wanted_city: "Bengaluru" });

    const code = `L${randomUUID().slice(0, 8).toUpperCase()}`;
    sql(`insert into public.beta_codes (code, max_uses) values ('${code}', 1)`);
    expect((await u.client.rpc("claim_join", { p_source: null, p_code: ` ${code.toLowerCase()} ` })).data).toEqual({ status: "approved", code_ok: true });
    expect(accessOf(u)).toBe("approved|code|naukri-group");
  });

  it("cannot agree to Job Hunter's AI, so it cannot spend AI credit", async () => {
    const u = await makeUser();
    setStatus(u, "waiting");
    expect((await u.client.rpc("set_hosted_ai_agreed", { p_agreed: true })).error?.message).toMatch(/waiting for approval/);
    setStatus(u, "approved", "admin");
    expect((await u.client.rpc("set_hosted_ai_agreed", { p_agreed: true })).error).toBeNull();
  });

  it("sees only its own row, and none of the invite tables", async () => {
    const u = await makeUser();
    await makeUser();
    expect((await u.client.from("beta_access").select("user_id")).data).toEqual([{ user_id: u.userId }]);
    for (const t of ["beta_invites", "beta_codes", "beta_settings", "app_admins", "admin_log"]) {
      expect((await u.client.from(t).select("*")).error, t).not.toBeNull();
    }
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
    expect((await u.client.rpc("admin_list_access", { p_status: "waiting" })).error).not.toBeNull();
    expect((await u.client.rpc("admin_decide", { p_users: [u.userId], p_decision: "approved" })).error).not.toBeNull();
    expect((await u.client.rpc("admin_access_counts")).error).not.toBeNull();
    expect((await boss.client.rpc("is_admin")).data).toBe(true);
  });

  it("lists waiting accounts, approves them once with one email each, and logs it", async () => {
    const u = await makeUser();
    setStatus(u, "waiting");
    await u.client.rpc("claim_join", { p_source: "pm-group", p_code: null });
    const listed = (await boss.client.rpc("admin_list_access", { p_status: "waiting" })).data as { user_id: string; email: string; join_source: string; provider: string }[];
    expect(listed.find((r) => r.user_id === u.userId)).toMatchObject({ email: u.email, join_source: "pm-group", provider: "email" });

    const first = await boss.client.rpc("admin_decide", { p_users: [u.userId], p_decision: "approved" });
    expect(first.data).toEqual([{ user_id: u.userId, email: u.email }]);
    await boss.client.rpc("admin_mark_emailed", { p_users: [u.userId] });
    expect(accessOf(u)).toBe("approved|admin|pm-group");
    // Approving again changes nothing and emails nobody.
    expect((await boss.client.rpc("admin_decide", { p_users: [u.userId], p_decision: "approved" })).data).toEqual([]);
    expect(sql(`select count(*) from public.admin_log where target_user = '${u.userId}' and admin_id = '${boss.userId}' and action = 'approved'`)).toBe("1");
  });

  it("declining withdraws agreement to Job Hunter's AI", async () => {
    const u = await makeUser();
    expect((await u.client.rpc("set_hosted_ai_agreed", { p_agreed: true })).error).toBeNull();
    expect((await boss.client.rpc("admin_decide", { p_users: [u.userId], p_decision: "declined" })).data).toEqual([]);
    expect(sql(`select hosted_ai_agreed_at is null from public.accounts where user_id = '${u.userId}'`)).toBe("t");
    expect(accessOf(u)).toBe("declined|open|-");
  });
});

describe("clean-up", () => {
  const SECRET = randomBytes(32).toString("hex");
  beforeAll(async () => {
    const hash = "\\x" + createHash("sha256").update(SECRET).digest("hex");
    const { error } = await admin.from("alert_cron_keys").insert({ key_hash: hash });
    if (error) throw error;
  });

  it("deletes never-approved accounts after 30 days, and keeps the rest", async () => {
    const [old, recent, wasApproved] = [await makeUser(), await makeUser(), await makeUser()];
    setStatus(old, "waiting");
    setStatus(recent, "waiting");
    setStatus(wasApproved, "declined", "admin");
    sql(`update public.beta_access set requested_at = now() - interval '31 days' where user_id in ('${old.userId}', '${wasApproved.userId}')`);
    expect((await anon.rpc("purge_unapproved", { p_secret: "wrong" })).error).not.toBeNull();
    expect((await anon.rpc("purge_unapproved", { p_secret: SECRET })).error).toBeNull();
    const left = sql(`select string_agg(id::text, ',') from auth.users where id in ('${old.userId}', '${recent.userId}', '${wasApproved.userId}')`).split(",");
    expect(left.sort()).toEqual([recent.userId, wasApproved.userId].sort());
  });

  it("takes the email off the invite list when the account is deleted", async () => {
    const email = `leaver-${randomUUID()}@example.test`;
    sql(`insert into public.beta_invites (email) values ('${email}')`);
    const { data, error } = await admin.auth.admin.createUser({ email, password: randomUUID(), email_confirm: true });
    if (error) throw error;
    await admin.auth.admin.deleteUser(data.user.id);
    expect(sql(`select count(*) from public.beta_invites where email = '${email}'`)).toBe("0");
  });
});
