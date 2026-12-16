/** Custom credit amounts on /admin (admin_adjust_credits), against LOCAL Supabase only. */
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

type U = { client: SupabaseClient; userId: string };
async function makeUser(): Promise<U> {
  const email = `credits-${randomUUID()}@example.test`;
  const password = randomUUID();
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const client = newClient();
  const s = await client.auth.signInWithPassword({ email, password });
  if (s.error) throw s.error;
  return { client, userId: data.user.id };
}

describe("custom credit amounts", () => {
  let boss: U;
  beforeAll(async () => {
    boss = await makeUser();
    sql(`insert into public.app_admins (user_id) values ('${boss.userId}')`);
  });
  const adjust = (user: string, runs: number, cv: number, note: string | null = null) =>
    boss.client.rpc("admin_adjust_credits", { p_user: user, p_runs: runs, p_cv: cv, p_note: note });
  const held = (u: U) => sql(`select hosted_ai_bonus || '|' || free_cv_build_bonus from public.accounts where user_id = '${u.userId}'`);
  const logged = (u: U) => sql(`select string_agg(action || ':' || amount || ':' || coalesce(detail, '-'), ',' order by id) from public.admin_log where target_user = '${u.userId}'`);

  it("is refused to everyone who is not an admin", async () => {
    const u = await makeUser();
    expect((await u.client.rpc("admin_adjust_credits", { p_user: u.userId, p_runs: 50, p_cv: 0 })).error).not.toBeNull();
    expect(held(u)).toBe("0|0");
  });

  it("gives and takes back any whole amount, logging each with the note", async () => {
    const u = await makeUser();
    expect((await adjust(u.userId, 8, 2, "WhatsApp group A")).data).toEqual({ runs: 8, cv: 2, bonus: 8, cv_bonus: 2 });
    expect((await adjust(u.userId, -5, 0)).data).toEqual({ runs: -5, cv: 0, bonus: 3, cv_bonus: 2 });
    expect(held(u)).toBe("3|2");
    expect(logged(u)).toBe("bonus:8:WhatsApp group A,cv_bonus:2:WhatsApp group A,bonus:-5:-");
  });

  it("stops at 0 and at the limits, logging only what was actually given", async () => {
    const u = await makeUser();
    expect((await adjust(u.userId, -5, -1)).data).toEqual({ runs: 0, cv: 0, bonus: 0, cv_bonus: 0 });
    await adjust(u.userId, 95, 18);
    expect((await adjust(u.userId, 10, 5)).data).toEqual({ runs: 5, cv: 2, bonus: 100, cv_bonus: 20 });
    expect(logged(u)).toBe("bonus:95:-,cv_bonus:18:-,bonus:5:-,cv_bonus:2:-");
  });

  it("refuses amounts past the limits and a change of nothing", async () => {
    const u = await makeUser();
    expect((await adjust(u.userId, 101, 0)).error?.message).toMatch(/between -100 and 100/);
    expect((await adjust(u.userId, 0, -21)).error?.message).toMatch(/between -20 and 20/);
    expect((await adjust(u.userId, 0, 0)).error?.message).toMatch(/nothing to change/);
    expect(held(u)).toBe("0|0");
  });
});
