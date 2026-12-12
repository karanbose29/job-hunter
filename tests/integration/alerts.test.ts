/** B4 alerts, against LOCAL Supabase only. */
import { readFileSync } from "node:fs";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import type { Mail } from "@/lib/alerts/email";
import { deleteAccount, exportAll } from "@/lib/services/account";
import { addJob } from "@/lib/services/applications";
import { addTask } from "@/lib/services/crm";
import { getAlertSettings, myDigest, recentDeliveries, runAlerts, saveAlertSettings, unsubscribe } from "@/lib/services/alerts";

const E = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m![1], m![2]]));
if (!E.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1")) throw new Error("Integration tests only run against local Supabase.");
const admin = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });
const anon = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
const SECRET = randomBytes(32).toString("hex");
const indiaToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const isoDow = () => { const d = new Date(`${indiaToday()}T00:00:00Z`).getUTCDay(); return d === 0 ? 7 : d; };

type U = { supabase: SupabaseClient; userId: string; email: string };
async function makeUser(): Promise<U> {
  const email = `test-${randomUUID()}@example.test`;
  const password = randomUUID();
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const supabase = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  const s = await supabase.auth.signInWithPassword({ email, password });
  if (s.error) throw s.error;
  return { supabase, userId: data.user.id, email };
}
const ALL = { include_tasks: true, include_follow_ups: true, include_jobs: true };
const run = (send: (m: Mail) => Promise<{ ok: true } | { ok: false; error: string }>, secret = SECRET) =>
  runAlerts({ anon, secret, send, appUrl: "https://job-hunter.tech", limit: 100 });

beforeAll(async () => {
  const hash = "\\x" + createHash("sha256").update(SECRET).digest("hex");
  const { error } = await admin.from("alert_cron_keys").insert({ key_hash: hash });
  if (error) throw error;
});

describe("B4 digest", () => {
  it("lists due tasks, follow-ups, applications to confirm and new matching jobs, as the settings allow", async () => {
    const u = await makeUser();
    const { job, application } = await addJob(u, { title: "PM", company: "Acme", description: "x" });
    const today = indiaToday();
    await addTask(u, { title: "Overdue", due_on: "2026-01-01", jobId: job.id });
    await addTask(u, { title: "Today", due_on: today });
    await addTask(u, { title: "Future", due_on: "2999-01-01" });
    await addTask(u, { title: "Undated" });
    const { job: j2, application: a2 } = await addJob(u, { title: "Analyst", company: "Kite", description: "x" });
    await admin.from("applications").update({ stage: "applied" }).eq("id", a2.id);
    await admin.from("applications").update({ stage_changed_at: new Date(Date.now() - 8 * 864e5).toISOString() }).eq("id", a2.id);
    await admin.from("applications").update({ awaiting_confirmation: true }).eq("id", application.id);
    const src = (await admin.from("job_sources").insert({ user_id: u.userId, provider: "greenhouse", board: "examplefintech", company: "Example Fintech" }).select("id").single()).data!;
    const ins = await admin.from("found_jobs").insert([
      { user_id: u.userId, source_id: src.id, external_id: "1", title: "Fits", first_seen_at: new Date().toISOString(), company: "Example Fintech", url: "https://example.com/1", match_level: "meets" },
      { user_id: u.userId, source_id: src.id, external_id: "2", title: "Misses", first_seen_at: new Date().toISOString(), company: "Example Fintech", url: "https://example.com/2", match_level: "misses" },
      { user_id: u.userId, source_id: src.id, external_id: "3", title: "Old", company: "Example Fintech", url: "https://example.com/3", match_level: "meets", first_seen_at: "2026-01-01T00:00:00Z" },
    ]);
    expect(ins.error).toBeNull();
    process.env.JOB_SOURCES_ENABLED = "1";
    let d = await myDigest(u);
    expect(d.tasks).toMatchObject({ count: 2, overdue: 1 });
    expect(d.tasks.items.map((t) => [t.title, t.job_title])).toEqual([["Overdue", "PM"], ["Today", null]]);
    expect(d.follow_ups.items.map((a) => a.job_id)).toEqual([j2.id]);
    expect(d.confirm.items.map((a) => a.job_id)).toEqual([job.id]);
    expect(d.jobs.items.map((j) => j.title)).toEqual(["Fits"]);
    process.env.JOB_SOURCES_ENABLED = "";
    expect((await myDigest(u)).jobs.count).toBe(0);
    await saveAlertSettings(u, { email_enabled: false, frequency: "daily", weekday: 1, include_tasks: false, include_follow_ups: true, include_jobs: true });
    d = await myDigest(u);
    expect([d.tasks.count, d.follow_ups.count]).toEqual([0, 1]);
  });
});

describe("B4 settings", () => {
  it("start off, save through the function only, and validate", async () => {
    const u = await makeUser();
    expect(await getAlertSettings(u)).toMatchObject({ email_enabled: false, frequency: "weekly" });
    await expect(saveAlertSettings(u, { email_enabled: true, frequency: "weekly", weekday: 3, include_tasks: false, include_follow_ups: false, include_jobs: false })).rejects.toThrow(/at least one/);
    await expect(saveAlertSettings(u, { email_enabled: true, frequency: "weekly", weekday: 9, ...ALL })).rejects.toThrow();
    await saveAlertSettings(u, { email_enabled: true, frequency: "weekly", weekday: 3, ...ALL });
    expect(await getAlertSettings(u)).toMatchObject({ email_enabled: true, weekday: 3 });
    // No direct writes: the token and sent time cannot be set by the candidate.
    expect((await u.supabase.from("alert_settings").update({ unsubscribe_token: randomUUID() }).eq("user_id", u.userId)).error).toBeTruthy();
    expect((await u.supabase.from("alert_deliveries").insert({ user_id: u.userId, period: "2026-01-01" })).error).toBeTruthy();
  });
});

describe("B4 scheduled emails", () => {
  it("needs the registered secret", async () => {
    await expect(run(async () => ({ ok: true }), "x".repeat(64))).rejects.toThrow(/not allowed/);
    const u = await makeUser();
    expect((await u.supabase.rpc("claim_alert_digests", { p_secret: SECRET })).error).toBeTruthy();
    expect((await anon.rpc("alert_digest", { p_user: u.userId, p_since: "2026-01-01" })).error).toBeTruthy();
  });

  it("emails each due candidate once a day, skips empty digests, records failures, and respects the weekday", async () => {
    const due = await makeUser();
    const empty = await makeUser();
    const off = await makeUser();
    const otherDay = await makeUser();
    const failing = await makeUser();
    for (const u of [due, empty, off, otherDay, failing]) await addTask(u, { title: `Task for ${u === empty ? "later" : "today"}`, due_on: u === empty ? "2999-01-01" : indiaToday() });
    await saveAlertSettings(due, { email_enabled: true, frequency: "daily", weekday: 1, ...ALL });
    await saveAlertSettings(empty, { email_enabled: true, frequency: "daily", weekday: 1, ...ALL });
    await saveAlertSettings(off, { email_enabled: false, frequency: "daily", weekday: 1, ...ALL });
    await saveAlertSettings(otherDay, { email_enabled: true, frequency: "weekly", weekday: (isoDow() % 7) + 1, ...ALL });
    await saveAlertSettings(failing, { email_enabled: true, frequency: "weekly", weekday: isoDow(), ...ALL });
    const mails: Mail[] = [];
    await run(async (m) => { mails.push(m); return m.to === failing.email ? { ok: false, error: "Email service answered 500" } : { ok: true }; });
    const to = (u: U) => mails.filter((m) => m.to === u.email);
    expect(to(due)).toHaveLength(1);
    expect(to(due)[0].subject).toBe("Job Hunter: 1 task due");
    expect(to(due)[0].oneClickUrl).toMatch(/^https:\/\/job-hunter\.tech\/unsubscribe\/one-click\?t=[0-9a-f-]{36}$/);
    expect([to(empty), to(off), to(otherDay)].map((x) => x.length)).toEqual([0, 0, 0]);
    expect(to(failing)).toHaveLength(1);
    expect((await recentDeliveries(due))[0]).toMatchObject({ status: "sent", counts: { tasks: 1 } });
    expect((await recentDeliveries(empty))[0]).toMatchObject({ status: "skipped" });
    expect((await recentDeliveries(failing))[0]).toMatchObject({ status: "failed", detail: "Email service answered 500" });
    expect((await getAlertSettings(due)).last_sent_at).not.toBeNull();
    expect((await getAlertSettings(failing)).last_sent_at).toBeNull();
    // A second run the same day sends nothing more to them.
    const again: Mail[] = [];
    await run(async (m) => { again.push(m); return { ok: true }; });
    expect(again.filter((m) => [due, failing].some((u) => u.email === m.to))).toEqual([]);
  });

  it("stops after one-click unsubscribe, with no sign-in", async () => {
    const u = await makeUser();
    await saveAlertSettings(u, { email_enabled: true, frequency: "daily", weekday: 1, ...ALL });
    const token = (await u.supabase.from("alert_settings").select("unsubscribe_token").single()).data!.unsubscribe_token as string;
    expect(await unsubscribe(anon, randomUUID())).toBe(false);
    expect(await unsubscribe(anon, "not-a-token")).toBe(false);
    expect(await unsubscribe(anon, token)).toBe(true);
    expect((await getAlertSettings(u)).email_enabled).toBe(false);
  });
});

describe("B4 privacy and account", () => {
  it("keeps settings and deliveries private, exports them, and deletes them with the account", async () => {
    const A = await makeUser();
    const B = await makeUser();
    await saveAlertSettings(A, { email_enabled: true, frequency: "daily", weekday: 1, ...ALL });
    await addTask(A, { title: "Due", due_on: indiaToday() });
    await run(async () => ({ ok: true }));
    expect((await B.supabase.from("alert_settings").select("*")).data).toEqual([]);
    expect((await B.supabase.from("alert_deliveries").select("*")).data).toEqual([]);
    expect((await anon.from("alert_settings").select("*")).data ?? []).toEqual([]);
    expect((await B.supabase.from("alert_cron_keys").select("*")).data ?? []).toEqual([]);
    const out = await exportAll(A) as unknown as Record<string, unknown[]>;
    expect([out.alert_settings.length, out.alert_deliveries.length]).toEqual([1, 1]);
    expect((await A.supabase.rpc("begin_account_deletion")).error).toBeNull();
    await expect(saveAlertSettings(A, { email_enabled: false, frequency: "daily", weekday: 1, ...ALL })).rejects.toThrow(/being deleted/);
    await deleteAccount(A);
    for (const t of ["alert_settings", "alert_deliveries"]) expect((await admin.from(t).select("user_id").eq("user_id", A.userId)).data).toEqual([]);
  });
});
