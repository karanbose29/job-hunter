/** The beta invite check (Supabase's "before user created" hook), against LOCAL Supabase only. */
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

const E = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m![1], m![2]]));
if (!E.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1")) throw new Error("Integration tests only run against local Supabase.");
const DB = E.SUPABASE_TEST_DB_URL;
if (!DB?.includes("@127.0.0.1")) throw new Error("SUPABASE_TEST_DB_URL must point at local Supabase.");
// The local stack's superuser, which can act as supabase_auth_admin (postgres cannot). Local only.
const SUPER_DB = DB.replace("://postgres:", "://supabase_admin:");

/**
 * Runs the statements in one transaction that is always rolled back, so turning invite-only on
 * here never refuses the accounts other test files are creating at the same time.
 * Returns the output of each select, one per line.
 */
const inRollback = (statements: string) =>
  execFileSync("psql", [SUPER_DB, "-At", "-v", "ON_ERROR_STOP=1", "-c", `begin; ${statements}; rollback;`]).toString()
    .split("\n").filter((l) => l && !["BEGIN", "ROLLBACK", "SET", "RESET", "UPDATE 1", "INSERT 0 1"].includes(l) && !l.startsWith("DELETE"));

const event = (email: string, code?: string) =>
  `'${JSON.stringify({ metadata: { name: "before-user-created" }, user: { email, user_metadata: code ? { invite_code: code } : {}, app_metadata: { provider: "email" } } })}'::jsonb`;
// Called as Supabase Auth calls it, so the grants and policies for supabase_auth_admin are tested too.
const hook = (email: string, code?: string) => `select public.before_user_created(${event(email, code)})`;

describe("beta invite check", () => {
  it("allows everyone while invite-only is off", () => {
    const [out] = inRollback(`set local role supabase_auth_admin; ${hook("anyone@example.test")}`);
    expect(JSON.parse(out)).toEqual({});
  });

  it("refuses a new account without an invite while invite-only is on", () => {
    const [out] = inRollback(`update public.beta_settings set invite_only = true; set local role supabase_auth_admin; ${hook("stranger@example.test")}`);
    expect(JSON.parse(out).error).toMatchObject({ http_code: 403, message: expect.stringMatching(/invite-only/) });
  });

  it("allows an invited email, whatever its case, and notes when it joined", () => {
    const email = `invited-${randomUUID()}@example.test`;
    const out = inRollback(`
      update public.beta_settings set invite_only = true;
      insert into public.beta_invites (email, wave) values ('${email}', 'wave-1');
      set local role supabase_auth_admin;
      ${hook(` ${email.toUpperCase()} `)};
      reset role;
      select joined_at is not null from public.beta_invites where email = '${email}'`);
    expect(out.map((l) => (l.startsWith("{") ? JSON.parse(l) : l))).toEqual([{}, "t"]);
  });

  it("allows a code until its uses run out, and refuses expired or unknown codes", () => {
    const out = inRollback(`
      update public.beta_settings set invite_only = true;
      delete from public.beta_codes where code in ('WAVE1-GROUP', 'OLD-CODE');
      insert into public.beta_codes (code, max_uses) values ('WAVE1-GROUP', 2);
      insert into public.beta_codes (code, expires_at) values ('OLD-CODE', now() - interval '1 day');
      set local role supabase_auth_admin;
      ${hook("a@example.test", "wave1-group")};
      ${hook("b@example.test", " WAVE1-GROUP ")};
      ${hook("c@example.test", "WAVE1-GROUP")};
      ${hook("d@example.test", "OLD-CODE")};
      ${hook("e@example.test", "NO-SUCH-CODE")};
      reset role;
      select uses from public.beta_codes where code = 'WAVE1-GROUP'`);
    const [a, b, c, d, e, uses] = out;
    expect(JSON.parse(a)).toEqual({});
    expect(JSON.parse(b)).toEqual({});
    for (const refused of [c, d, e]) expect(JSON.parse(refused).error.message).toMatch(/invite code is not valid/);
    expect(uses).toBe("2");
  });

  it("takes the email off the invite list when the account is deleted", async () => {
    const admin = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });
    const email = `leaver-${randomUUID()}@example.test`;
    const onList = () => execFileSync("psql", [DB, "-Atc", `select count(*) from public.beta_invites where email = '${email}'`]).toString().trim();
    execFileSync("psql", [DB, "-Atc", `insert into public.beta_invites (email) values ('${email}')`]);
    const { data, error } = await admin.auth.admin.createUser({ email, password: randomUUID(), email_confirm: true });
    if (error) throw error;
    expect(onList()).toBe("1");
    await admin.auth.admin.deleteUser(data.user.id);
    expect(onList()).toBe("0");
  });

  it("keeps the invite tables away from the API, and tells the sign-in page whether invites are needed", async () => {
    const anon = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
    expect((await anon.from("beta_invites").select("email")).error).not.toBeNull();
    expect((await anon.from("beta_codes").select("code")).error).not.toBeNull();
    expect((await anon.rpc("before_user_created", { event: {} })).error).not.toBeNull();
    expect(await anon.rpc("invite_only")).toMatchObject({ data: false, error: null });
  });
});
