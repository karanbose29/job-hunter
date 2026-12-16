/** The role title bank, against LOCAL Supabase only. */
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

type U = { client: SupabaseClient; userId: string; email: string };
async function makeUser(): Promise<U> {
  const email = `bank-${randomUUID()}@example.test`;
  const password = randomUUID();
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const client = newClient();
  const s = await client.auth.signInWithPassword({ email, password });
  if (s.error) throw s.error;
  return { client, userId: data.user.id, email };
}

/** Make a draft with these roles and approve it, as the profile page does. */
async function approveRoles(u: U, roles: string) {
  const made = await u.client.rpc("replace_profile_draft", { p_data: {}, p_preferences: { desired_roles: roles, locations: "Bengaluru" }, p_warnings: [], p_source_cv_id: null });
  expect(made.error).toBeNull();
  const id = (await u.client.from("profile_versions").select("id").eq("status", "draft").single()).data!.id;
  expect((await u.client.rpc("approve_profile_draft", { p_id: id })).error).toBeNull();
}

// Unique per run, so other test files and earlier runs do not change the counts.
const tag = randomUUID().slice(0, 8);
const uses = (title: string) => sql(`select coalesce((select uses::text from public.role_title_bank where key = public.role_title_key('${title}')), '-')`);

describe("role title bank", () => {
  let boss: U;
  beforeAll(async () => {
    boss = await makeUser();
    sql(`insert into public.app_admins (user_id) values ('${boss.userId}')`);
  });

  it("counts each title a candidate newly approves, once, without who", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const t1 = `Growth hacker ${tag}`;
    const t2 = `Chief vibes officer ${tag}`;
    await approveRoles(a, `${t1}, ${t2}`);
    expect([uses(t1), uses(t2)]).toEqual(["1", "1"]);
    // The same roles again, in other spacing and case, add nothing; a new candidate adds 1.
    await approveRoles(a, `  ${t1.toUpperCase()} ,${t2}`);
    expect(uses(t1)).toBe("1");
    await approveRoles(b, t1);
    expect(uses(t1)).toBe("2");
    // A draft that is never approved counts nothing.
    await b.client.rpc("replace_profile_draft", { p_data: {}, p_preferences: { desired_roles: `Unapproved ${tag}` }, p_warnings: [], p_source_cv_id: null });
    expect(uses(`Unapproved ${tag}`)).toBe("-");
    // No column could say who.
    expect(sql(`select string_agg(column_name, ',' order by ordinal_position) from information_schema.columns where table_schema = 'public' and table_name = 'role_title_bank'`))
      .toBe("key,title,uses,status,approved_title,first_seen,last_seen,reviewed_at");
  });

  it("is closed to candidates, who see only approved titles", async () => {
    const u = await makeUser();
    expect((await u.client.from("role_title_bank").select("*")).error).not.toBeNull();
    expect((await u.client.rpc("admin_list_role_titles")).error).not.toBeNull();
    expect((await u.client.rpc("admin_review_role_title", { p_key: "x", p_approve: true, p_title: "X" })).error).not.toBeNull();
    expect((await newClient().rpc("approved_role_titles")).error).not.toBeNull();
    expect((await u.client.rpc("approved_role_titles")).error).toBeNull();
  });

  it("lets an admin approve under a better name, reject, and take an approved title back, all logged", async () => {
    const u = await makeUser();
    const typed = `Prompt engineer ${tag}`;
    await approveRoles(u, `${typed}, Silly title ${tag}`);
    const key = sql(`select public.role_title_key('${typed}')`);
    const listed = (await boss.client.rpc("admin_list_role_titles")).data as { key: string; uses: number; status: string }[];
    expect(listed.find((r) => r.key === key)).toMatchObject({ uses: 1, status: "pending" });

    expect((await boss.client.rpc("admin_review_role_title", { p_key: key, p_approve: true, p_title: "a, b" })).error).not.toBeNull();
    expect((await boss.client.rpc("admin_review_role_title", { p_key: key, p_approve: true, p_title: `AI prompt engineer ${tag}` })).error).toBeNull();
    expect((await boss.client.rpc("admin_review_role_title", { p_key: sql(`select public.role_title_key('Silly title ${tag}')`), p_approve: false })).error).toBeNull();
    const shown = (await u.client.rpc("approved_role_titles")).data as string[];
    expect(shown).toContain(`AI prompt engineer ${tag}`);
    expect(shown.some((t) => t.startsWith("Silly title"))).toBe(false);

    // Other tests write to the same log at the same time, so only this test's entries are compared.
    const log = ((await boss.client.rpc("admin_list_log", { p_limit: 200 })).data as { action: string; detail: string | null }[])
      .filter((r) => r.detail?.includes(tag)).slice(0, 2);
    expect(log.map((r) => [r.action, r.detail])).toEqual([["role_reject", `Silly title ${tag}`], ["role_approve", `AI prompt engineer ${tag}`]]);

    expect((await boss.client.rpc("admin_review_role_title", { p_key: key, p_approve: false })).error).toBeNull();
    expect((await u.client.rpc("approved_role_titles")).data as string[]).not.toContain(`AI prompt engineer ${tag}`);
  });
});
