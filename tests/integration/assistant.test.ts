/** Proactive assistant: suggestions, choices and the watchlist, against LOCAL Supabase only. */
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { addJob, listBoard, moveStage, setInterviewAt } from "@/lib/services/applications";
import { addToWatchlist, briefingSteps, listWatchlist, loadSuggestions, newPriorityRoles, rememberChoice, removeFromWatchlist, undoChoice, WATCHLIST_MAX } from "@/lib/services/assistant";
import { addPerson } from "@/lib/services/crm";
import { rowDrafts, saveDraftMessage } from "@/lib/services/prep";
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
const daysAgo = (d: number) => new Date(Date.now() - d * 864e5).toISOString();

/** An Applied card whose follow-up clock started `days` ago. */
async function applied(u: U, days: number, company = "Acme") {
  const { application } = await addJob(u, { title: "Product Manager", company });
  await moveStage(u, application.id, "applied");
  const res = await admin.from("applications").update({ stage_changed_at: daysAgo(days) }).eq("id", application.id);
  if (res.error) throw res.error;
  return application.id;
}
const suggested = async (u: U) => loadSuggestions(u, await listBoard(u), null);

describe("proactive assistant", () => {
  it("works out follow-ups from the card: contact first, then follow-up, then Ghosted after 2", async () => {
    const u = await makeUser();
    const appId = await applied(u, 8);
    const [first] = await suggested(u);
    expect(first).toMatchObject({ type: "find_contact", applicationId: appId });

    // A recruiter linked to the application: straight to the follow-up.
    const contact = await admin.from("contacts").insert({ user_id: u.userId, name: "Asha Rao" }).select("id").single();
    await admin.from("application_contacts").insert({ user_id: u.userId, application_id: appId, contact_id: contact.data!.id, role: "recruiter" });
    expect((await suggested(u)).map((s) => s.type)).toEqual(["follow_up"]);

    // Two follow-ups since applying, the last 8 days ago, and no response recorded.
    await admin.from("application_events").insert([5, 8].map((d) => ({ user_id: u.userId, application_id: appId, kind: "followed_up", from_stage: "applied", to_stage: "applied", provenance: "manual", detail: {}, created_at: daysAgo(d) })));
    await admin.from("applications").update({ followed_up_at: daysAgo(8) }).eq("id", appId);
    const [ghost] = await suggested(u);
    expect(ghost).toMatchObject({ type: "ghosted", reason: "2 follow-ups sent, and no response recorded in Job Hunter." });
  });

  it("remembers snoozes and dismissals for the candidate only, and checks what they are about", async () => {
    const [u, other] = await Promise.all([makeUser(), makeUser()]);
    await applied(u, 9);
    const [s] = await suggested(u);
    expect(s.type).toBe("find_contact");
    await rememberChoice(u, { key: s.key, status: "snoozed", days: 3 });
    expect(await suggested(u)).toEqual([]);
    await rememberChoice(u, { key: s.key, status: "dismissed", reason: "Recruiter asked me to wait" });
    const rows = (await u.supabase.from("assistant_actions").select("status, dismiss_reason, snooze_until, application_id")).data!;
    expect(rows).toEqual([{ status: "dismissed", dismiss_reason: "Recruiter asked me to wait", snooze_until: null, application_id: s.applicationId }]);

    // Nobody else sees the choice, or can make one about this card.
    expect((await other.supabase.from("assistant_actions").select("id")).data).toEqual([]);
    await expect(rememberChoice(other, { key: s.key, status: "completed" })).rejects.toBeInstanceOf(UserError);
    await expect(rememberChoice(u, { key: "follow_up:nope", status: "completed" })).rejects.toBeInstanceOf(UserError);
    await expect(rememberChoice(u, { key: s.key, status: "snoozed", days: 30 })).rejects.toBeInstanceOf(UserError);
    const write = await other.supabase.from("assistant_actions").insert({ user_id: u.userId, action_key: s.key, action_type: "follow_up", status: "completed" });
    expect(write.error).toBeTruthy();
  });

  it("asks for the interview time, then reminds to prepare", async () => {
    const u = await makeUser();
    const { application } = await addJob(u, { title: "Strategy Lead", company: "Kite" });
    await moveStage(u, application.id, "interviewing");
    expect((await suggested(u)).map((s) => s.type)).toEqual(["interview_date"]);
    const tomorrow = new Date(Date.now() + 864e5 + 5.5 * 3600e3).toISOString().slice(0, 16);
    await setInterviewAt(u, application.id, tomorrow);
    expect((await suggested(u)).map((s) => [s.type, s.priority])).toEqual([["interview_prep", "urgent"]]);
    const events = (await u.supabase.from("application_events").select("kind").eq("application_id", application.id)).data!.map((e) => e.kind);
    expect(events).toContain("interview_time_changed");
    await expect(setInterviewAt(u, application.id, "2026-02-30T10:00")).rejects.toBeInstanceOf(UserError);
  });

  it("keeps one watchlist entry per company, however it is spelt, private and capped", async () => {
    const [u, other] = await Promise.all([makeUser(), makeUser()]);
    const a = await addToWatchlist(u, "Razorpay Software Pvt. Ltd.");
    const b = await addToWatchlist(u, "  razorpay software  ");
    expect(b.id).toBe(a.id);
    expect((await listWatchlist(u)).map((w) => w.company_name)).toEqual(["Razorpay Software Pvt. Ltd."]);
    expect(await listWatchlist(other)).toEqual([]);
    await removeFromWatchlist(other, a.id);
    expect(await listWatchlist(u)).toHaveLength(1);
    await expect(addToWatchlist(u, " ")).rejects.toBeInstanceOf(UserError);

    await admin.from("company_watchlist").insert(Array.from({ length: WATCHLIST_MAX - 1 }, (_, n) => ({ user_id: u.userId, company_name: `Company ${n}` })));
    await expect(addToWatchlist(u, "One Too Many")).rejects.toThrow(/up to 50/);
    await removeFromWatchlist(u, a.id);
    expect(await listWatchlist(u)).toHaveLength(WATCHLIST_MAX - 1);
  });

  it("takes a choice back with Undo, only the candidate's own", async () => {
    const [u, other] = await Promise.all([makeUser(), makeUser()]);
    await applied(u, 9);
    const [s] = await suggested(u);
    await rememberChoice(u, { key: s.key, status: "dismissed" });
    expect(await suggested(u)).not.toContainEqual(expect.objectContaining({ key: s.key }));
    await undoChoice(other, s.key);
    expect(await suggested(u)).not.toContainEqual(expect.objectContaining({ key: s.key }));
    await undoChoice(u, s.key);
    expect((await suggested(u))[0].key).toBe(s.key);
    await expect(undoChoice(u, "nope")).rejects.toBeInstanceOf(UserError);
  });

  it("reads the Hunt pill's list from a few columns, and counts this week's strong new roles", async () => {
    const u = await makeUser();
    await applied(u, 9);
    expect((await briefingSteps(u, null)).map((s) => s.id.split("-")[0])).toEqual(["find_contact"]);
    expect(await newPriorityRoles(u, null)).toBe(0);
  });

  it("loads row drafts in one go: saved text first, and only the candidate's own people with an email", async () => {
    const [u, other] = await Promise.all([makeUser(), makeUser()]);
    const a1 = await applied(u, 9, "Nykaa");
    const a2 = await applied(u, 9, "Swiggy");
    const job = async (appId: string) => {
      const r = await admin.from("applications").select("job_id, jobs(id, title, company)").eq("id", appId).single();
      return r.data!.jobs as unknown as { id: string; title: string; company: string };
    };
    const [j1, j2] = await Promise.all([job(a1), job(a2)]);
    await saveDraftMessage(u, j1.id, "follow_up", { subject: "Checking in", body: "Hello Priya, still keen." });
    await addPerson(u, j1.id, "recruiter", { input: { name: "Priya Shah", email: "priya@example.test" } });
    await addPerson(u, j2.id, "recruiter", { input: { name: "No Email" } });
    const rows = [
      { key: "k1", applicationId: a1, kind: "follow_up" as const, job: j1 },
      { key: "k2", applicationId: a2, kind: "follow_up" as const, job: j2 },
    ];
    const out = await rowDrafts(u, rows);
    expect(out.k1).toMatchObject({ subject: "Checking in", saved: true, recipients: [{ name: "Priya Shah", email: "priya@example.test" }] });
    expect(out.k2).toMatchObject({ saved: false, recipients: [] });
    expect(out.k2.body).toContain("Product Manager role at Swiggy");
    // Someone else asking for these applications gets templates with no people and no saved text.
    const theirs = await rowDrafts(other, rows);
    expect(theirs.k1).toMatchObject({ saved: false, recipients: [] });
    expect(await rowDrafts(u, [])).toEqual({});
  });
});
