/** The admin bin: bin, restore, and delete for good with CV files, against LOCAL Supabase only. */
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import { uploadCv } from "@/lib/services/profile";
import { binAccount, purgeAccount, restoreAccount } from "@/lib/services/admin-bin";

const E = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m![1], m![2]]));
if (!E.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1")) throw new Error("Integration tests only run against local Supabase.");
const DB = E.SUPABASE_TEST_DB_URL;
if (!DB?.includes("@127.0.0.1")) throw new Error("SUPABASE_TEST_DB_URL must point at local Supabase.");
const admin = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });
const newClient = () => createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
const sql = (q: string) => execFileSync("psql", [DB, "-At", "-v", "ON_ERROR_STOP=1", "-c", q]).toString().trim();

type U = { supabase: SupabaseClient; userId: string; email: string; password: string };
async function makeUser(): Promise<U> {
  const email = `bin-${randomUUID()}@example.test`;
  const password = randomUUID();
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const supabase = newClient();
  const s = await supabase.auth.signInWithPassword({ email, password });
  if (s.error) throw s.error;
  return { supabase, userId: data.user.id, email, password };
}
const signIn = async (u: U) => (await newClient().auth.signInWithPassword({ email: u.email, password: u.password })).error;
const cvFiles = (u: U) => Number(sql(`select count(*) from storage.objects where bucket_id = 'cvs' and (storage.foldername(name))[1] = '${u.userId}'`));

describe("admin bin", () => {
  let boss: U;
  beforeAll(async () => {
    boss = await makeUser();
    sql(`insert into public.app_admins (user_id) values ('${boss.userId}')`);
  });

  it("is refused to everyone who is not an admin", async () => {
    const u = await makeUser(); const v = await makeUser();
    expect((await u.supabase.rpc("admin_bin_account", { p_user: v.userId })).error).not.toBeNull();
    expect((await u.supabase.rpc("admin_list_bin")).error).not.toBeNull();
    expect((await u.supabase.rpc("admin_begin_purge", { p_user: v.userId, p_confirm: v.email })).error).not.toBeNull();
    expect((await u.supabase.from("admin_bin").select("*")).error).not.toBeNull();
  });

  it("will not bin your own account or another admin's", async () => {
    await expect(binAccount(boss, boss.userId, null)).rejects.toThrow(/cannot bin your own account/);
    const other = await makeUser();
    sql(`insert into public.app_admins (user_id) values ('${other.userId}')`);
    await expect(binAccount(boss, other.userId, null)).rejects.toThrow(/admin.s account cannot be binned/);
  });

  it("blocks sign-in, ends sessions and freezes the account, then restore undoes all of it", async () => {
    const u = await makeUser();
    await binAccount(boss, u.userId, "duplicate");
    expect(sql(`select (purge_after - binned_at) = interval '30 days' from public.admin_bin where user_id = '${u.userId}'`)).toBe("t");
    expect(await signIn(u)).not.toBeNull();
    expect(sql(`select count(*) from auth.sessions where user_id = '${u.userId}'`)).toBe("0");
    // A page they still have open keeps its access token for up to an hour, but cannot change anything.
    expect((await u.supabase.from("contacts").insert({ user_id: u.userId, name: "Asha" })).error?.message).toMatch(/being deleted/);
    const listed = (await boss.supabase.rpc("admin_list_accounts", { p_search: u.email })).data as unknown[];
    expect(listed).toHaveLength(0);
    const bin = (await boss.supabase.rpc("admin_list_bin")).data as { user_id: string; reason: string }[];
    expect(bin.find((r) => r.user_id === u.userId)?.reason).toBe("duplicate");
    await expect(binAccount(boss, u.userId, null)).rejects.toThrow(/already in the bin/);

    await restoreAccount(boss, u.userId);
    expect(await signIn(u)).toBeNull();
    expect((await u.supabase.from("contacts").insert({ user_id: u.userId, name: "Asha" })).error).toBeNull();
    expect(sql(`select count(*) from public.account_deletions where user_id = '${u.userId}'`)).toBe("0");
    expect((await boss.supabase.rpc("admin_list_accounts", { p_search: u.email })).data).toHaveLength(1);
    const log = sql(`select string_agg(action, ',' order by id) from public.admin_log where target_user = '${u.userId}'`);
    expect(log).toBe("bin,restore");
  });

  it("deletes for good only with the right email before 30 days, removing CV files and every row", async () => {
    const u = await makeUser();
    await uploadCv(u, new File([readFileSync("fixtures/synthetic-cv.docx")], "synthetic-cv.docx"));
    expect(cvFiles(u)).toBeGreaterThan(0);
    await binAccount(boss, u.userId, "spam");

    // Before its purge starts, the admin cannot see or touch the files.
    const peek = await boss.supabase.storage.from("cvs").list(u.userId);
    expect(peek.data ?? []).toHaveLength(0);
    await expect(purgeAccount(boss, u.userId, null)).rejects.toThrow(/Type their email/);
    await expect(purgeAccount(boss, u.userId, "someone@else.test")).rejects.toThrow(/does not match/);
    expect(cvFiles(u)).toBeGreaterThan(0);

    await purgeAccount(boss, u.userId, `  ${u.email.toUpperCase()} `);
    expect(cvFiles(u)).toBe(0);
    expect(sql(`select count(*) from auth.users where id = '${u.userId}'`)).toBe("0");
    expect(sql(`select count(*) from public.accounts where user_id = '${u.userId}'`)).toBe("0");
    expect(sql(`select string_agg(action || ':' || coalesce(detail, '-'), ',' order by id) from public.admin_log where target_user = '${u.userId}'`)).toBe("bin:-,purge:-");
  });

  it("deletes without the email once 30 days are up, but keeps an account at day 29", async () => {
    const due = await makeUser(); const early = await makeUser();
    await binAccount(boss, due.userId, null);
    await binAccount(boss, early.userId, null);
    sql(`update public.admin_bin set purge_after = now() - interval '1 minute' where user_id = '${due.userId}'`);
    sql(`update public.admin_bin set purge_after = now() + interval '1 day' where user_id = '${early.userId}'`);
    await purgeAccount(boss, due.userId, null);
    await expect(purgeAccount(boss, early.userId, null)).rejects.toThrow(/Type their email/);
    expect(sql(`select count(*) from auth.users where id = '${due.userId}'`)).toBe("0");
    expect(sql(`select count(*) from auth.users where id = '${early.userId}'`)).toBe("1");
  });

  it("empties with 'empty bin', and cannot be restored once deletion has started", async () => {
    const u = await makeUser();
    await binAccount(boss, u.userId, null);
    sql(`update public.admin_bin set purging_at = now() where user_id = '${u.userId}'`);
    await expect(restoreAccount(boss, u.userId)).rejects.toThrow(/already started/);
    await purgeAccount(boss, u.userId, "Empty bin");
    expect(sql(`select count(*) from auth.users where id = '${u.userId}'`)).toBe("0");
  });
});
