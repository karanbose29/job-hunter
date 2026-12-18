/** Referral rows on the dashboard: ask, sent, undo, check in. Against LOCAL Supabase only, synthetic data. */
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { addJob, listBoard } from "@/lib/services/applications";
import { loadSuggestions, rememberChoice } from "@/lib/services/assistant";
import { checkedIn, isReferralUndo, sendAsk, undoReferral } from "@/lib/services/referral-asks";
import { UserError } from "@/lib/services/types";

const E = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m![1], m![2]]));
if (!E.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1")) throw new Error("Integration tests only run against local Supabase.");
const admin = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });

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
const rows = async (u: U) => (await loadSuggestions(u, await listBoard(u), null)).filter((s) => s.type.startsWith("referral_"));
const contact = async (u: U, name: string, company: string, strength: number) => {
  const r = await admin.from("contacts").insert({ user_id: u.userId, name, company, relationship_strength: strength, how_we_know: "Worked together at Lumen" }).select("id").single();
  if (r.error) throw r.error;
  return r.data.id as string;
};

describe("referral rows", () => {
  it("suggests asking the closest person, clears on I've sent it, and Undo puts it back", async () => {
    const [u, other] = await Promise.all([makeUser(), makeUser()]);
    const { job } = await addJob(u, { title: "Senior PM", company: "Swiggy Pvt. Ltd.", source_url: "https://jobs.lever.co/swiggy/abc" });
    await contact(u, "Barely Known", "Swiggy", 1);
    const close = await contact(u, "Priya Shah", "Swiggy", 3);
    await contact(other, "Not Theirs", "Swiggy", 3);

    const [r] = await rows(u);
    expect(r).toMatchObject({ type: "referral_ask", what: "Ask Priya Shah about this role", about: "Senior PM, Swiggy Pvt. Ltd." });
    expect(r.ask).toMatchObject({ kind: "ask", jobId: job.id, role: { url: "https://jobs.lever.co/swiggy/abc" } });

    // The new suggestion types can be snoozed (the database knows them).
    await rememberChoice(u, { key: r.key, status: "snoozed", days: 3 });
    expect(await rows(u)).toEqual([]);
    await admin.from("assistant_actions").delete().eq("user_id", u.userId);

    const token = await sendAsk(u, job.id, close);
    expect(isReferralUndo(token)).toBe(true);
    expect(await rows(u)).toEqual([]);
    const link = await admin.from("application_contacts").select("role, referral_status").eq("contact_id", close).single();
    expect(link.data).toEqual({ role: "referrer", referral_status: "asked" });

    // Someone else cannot undo it, and Undo takes the person back off the job.
    await undoReferral(other, token);
    expect((await admin.from("application_contacts").select("id").eq("contact_id", close)).data).toHaveLength(1);
    await undoReferral(u, token);
    expect((await admin.from("application_contacts").select("id").eq("contact_id", close)).data).toHaveLength(0);
    expect((await rows(u)).map((s) => s.type)).toEqual(["referral_ask"]);
    await expect(undoReferral(u, "nonsense")).rejects.toBeInstanceOf(UserError);
  });

  it("suggests checking in a week after asking, and I've checked in starts the week again", async () => {
    const u = await makeUser();
    const { job, application } = await addJob(u, { title: "Category Lead", company: "Zomato" });
    const rahul = await contact(u, "Rahul Mehta", "Zomato", 2);
    await sendAsk(u, job.id, rahul);
    const old = new Date(Date.now() - 8 * 864e5).toISOString().slice(0, 10);
    await admin.from("application_contacts").update({ last_contacted_on: old }).eq("contact_id", rahul);
    await admin.from("applications").update({ stage: "applied" }).eq("id", application.id);

    const [r] = await rows(u);
    expect(r).toMatchObject({ type: "referral_checkin", what: "Check in with Rahul Mehta", key: `referral_checkin:${application.id}:${old}` });
    const token = await checkedIn(u, r.ask!.linkId!);
    expect(await rows(u)).toEqual([]);
    await undoReferral(u, token);
    expect((await admin.from("application_contacts").select("last_contacted_on").eq("contact_id", rahul).single()).data?.last_contacted_on).toBe(old);
    expect((await rows(u)).map((s) => s.type)).toEqual(["referral_checkin"]);
  });
});
