/** Update and offer email choices, against LOCAL Supabase only. */
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { deleteAccount, exportAll } from "@/lib/services/account";
import { getEmailChoices, saveEmailChoices, unsubscribeMarketing } from "@/lib/services/email-choices";

const E = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m![1], m![2]]));
if (!E.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1")) throw new Error("Integration tests only run against local Supabase.");
const admin = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });
const anon = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });

type U = { supabase: SupabaseClient; userId: string };
async function makeUser(): Promise<U> {
  const email = `test-${randomUUID()}@example.test`;
  const password = randomUUID();
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const supabase = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  const s = await supabase.auth.signInWithPassword({ email, password });
  if (s.error) throw s.error;
  return { supabase, userId: data.user.id };
}
const tokenOf = async (u: U) => (await u.supabase.from("email_choices").select("unsubscribe_token").eq("user_id", u.userId).single()).data!.unsubscribe_token as string;

describe("email choices", () => {
  it("start on at sign-up, each with a private token, and save separately", async () => {
    const u = await makeUser();
    expect(await getEmailChoices(u)).toEqual({ updates: true, offers: true });
    expect(await tokenOf(u)).toMatch(/^[0-9a-f-]{36}$/);
    await saveEmailChoices(u, { updates: true, offers: false });
    expect(await getEmailChoices(u)).toEqual({ updates: true, offers: false });
    // No direct writes, and nobody else's row is visible.
    expect((await u.supabase.from("email_choices").update({ unsubscribe_token: randomUUID() }).eq("user_id", u.userId)).error).toBeTruthy();
    const other = await makeUser();
    expect((await other.supabase.from("email_choices").select("user_id").eq("user_id", u.userId)).data).toEqual([]);
    expect((await anon.from("email_choices").select("user_id")).data ?? []).toEqual([]);
  });

  it("the email link stops both kinds without signing in, and only for that token", async () => {
    const u = await makeUser();
    const bystander = await makeUser();
    expect(await unsubscribeMarketing(anon, randomUUID())).toBe(false);
    expect(await unsubscribeMarketing(anon, "not-a-token")).toBe(false);
    expect(await unsubscribeMarketing(anon, await tokenOf(u))).toBe(true);
    expect(await getEmailChoices(u)).toEqual({ updates: false, offers: false });
    expect(await getEmailChoices(bystander)).toEqual({ updates: true, offers: true });
    const row = (await u.supabase.from("email_choices").select("unsubscribed_at").eq("user_id", u.userId).single()).data!;
    expect(row.unsubscribed_at).toBeTruthy();
  });

  it("is in the export and goes with the account", async () => {
    const u = await makeUser();
    const out = (await exportAll(u)) as unknown as Record<string, unknown[]>;
    expect(out.email_choices).toHaveLength(1);
    await deleteAccount(u);
    expect((await admin.from("email_choices").select("user_id").eq("user_id", u.userId)).data).toEqual([]);
  });
});
