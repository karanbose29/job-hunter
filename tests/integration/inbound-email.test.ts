/**
 * Runs against LOCAL Supabase only. The inbound-email webhook end to end: its secret, a Gmail
 * confirmation code reaching the candidate, and alert jobs added once, matched and owner-only.
 * All emails are synthetic.
 */
import { readFileSync } from "node:fs";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST } from "@/app/api/webhooks/inbound-email/route";
import { getInboundSetup } from "@/lib/services/inbound-email";
import { listFound } from "@/lib/services/sources";

function env() {
  const out: Record<string, string> = {};
  for (const line of readFileSync(".env.local", "utf8").split("\n")) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}
const E = env();
if (!E.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1")) throw new Error("Integration tests only run against local Supabase.");
const admin = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });
const anon = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
const CRON = randomBytes(32).toString("hex");
const INBOUND = randomBytes(32).toString("hex");

type User = { supabase: SupabaseClient; userId: string; alias: string };
async function makeUser(): Promise<User> {
  const email = `test-${randomUUID()}@example.test`;
  const password = randomUUID();
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const supabase = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  const signIn = await supabase.auth.signInWithPassword({ email, password });
  if (signIn.error) throw signIn.error;
  const acc = await supabase.from("accounts").select("inbound_alias").eq("user_id", data.user.id).single();
  if (acc.error) throw acc.error;
  return { supabase, userId: data.user.id, alias: acc.data.inbound_alias };
}

const saved: Record<string, string | undefined> = {};
const setEnv = (k: string, v: string | undefined) => { if (!(k in saved)) saved[k] = process.env[k]; if (v === undefined) delete process.env[k]; else process.env[k] = v; };

let A: User;
let B: User;
beforeAll(async () => {
  const { error } = await admin.from("alert_cron_keys").insert({ key_hash: "\\x" + createHash("sha256").update(CRON).digest("hex") });
  if (error) throw error;
  setEnv("NEXT_PUBLIC_SUPABASE_URL", E.NEXT_PUBLIC_SUPABASE_URL);
  setEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", E.NEXT_PUBLIC_SUPABASE_ANON_KEY);
  setEnv("CRON_SECRET", CRON);
  setEnv("INBOUND_EMAIL_SECRET", INBOUND);
  setEnv("INBOUND_EMAIL_ENABLED", "1");
  setEnv("RESEND_API_KEY", undefined);
  [A, B] = await Promise.all([makeUser(), makeUser()]);
  // A has an approved profile looking for analyst roles, so emailed jobs are matched on arrival.
  const pv = await admin.from("profile_versions").insert({
    user_id: A.userId, version: 1, status: "approved", approved_at: new Date().toISOString(),
    data: { headline: "Data Analyst", location: "Bengaluru", skills: ["SQL"] },
    preferences: { desired_roles: "Data Analyst", locations: "Bengaluru" },
  });
  if (pv.error) throw pv.error;
});
afterAll(() => {
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
});

const to = (u: User) => `${u.alias}@inbound.job-hunter.tech`;
const post = (body: unknown, auth: Record<string, string> = { authorization: `Bearer ${INBOUND}` }, query = "") =>
  POST(new Request(`http://localhost/api/webhooks/inbound-email${query}`, { method: "POST", headers: { "content-type": "application/json", ...auth }, body: JSON.stringify(body) }));

const alert = (u: User, messageId: string, jobs: [string, string, string][]) => ({
  items: [{
    MessageId: `<${messageId}@mail.example>`, From: { Name: "LinkedIn", Address: "jobalerts-noreply@linkedin.com" },
    To: [{ Address: "candidate@gmail.example" }], Recipients: [to(u)], Subject: "New jobs for you",
    RawHtmlBody: jobs.map(([id, title, line]) => `<a href="https://www.linkedin.com/comm/jobs/view/${id}/?trackingId=x">${title}</a><p>${line}</p>`).join("")
      + `<a href="https://www.linkedin.com/comm/psettings/email-unsubscribe?x=1">Unsubscribe</a>`,
  }],
});

describe("webhook secret", () => {
  it("refuses requests without the inbound secret, with a wrong one, or with only the cron header shape", async () => {
    const body = alert(A, "auth-1", [["4100000001", "Data Analyst", "Acme · Bengaluru"]]);
    expect((await post(body, {})).status).toBe(401);
    expect((await post(body, { authorization: `Bearer ${INBOUND}x` })).status).toBe(401);
    expect((await post(body, { authorization: "Bearer " + "a".repeat(64) })).status).toBe(401);
    expect((await post(body, {}, `?secret=${CRON}`)).status).toBe(401);
    const { count } = await A.supabase.from("found_jobs").select("id", { count: "exact", head: true }).eq("source_type", "inbound_email");
    expect(count).toBe(0);
  });

  it("accepts the secret as a header or a query parameter, and does nothing while switched off", async () => {
    setEnv("INBOUND_EMAIL_ENABLED", undefined);
    expect(await (await post({}, { "x-inbound-secret": INBOUND })).json()).toEqual({ ok: true, off: true });
    expect(await (await post({}, {}, `?secret=${INBOUND}`)).json()).toEqual({ ok: true, off: true });
    setEnv("INBOUND_EMAIL_ENABLED", "1");
  });

  it("the database functions refuse callers without the cron secret", async () => {
    const r = await anon.rpc("inbound_resolve", { p_secret: INBOUND, p_alias: A.alias });
    expect(r.error?.code).toBe("42501");
    const w = await A.supabase.rpc("inbound_record_jobs", { p_secret: CRON, p_user: A.userId, p_message_id: "x", p_profile_version: null, p_items: [] });
    expect(w.error).not.toBeNull();
  });
});

describe("Gmail forwarding confirmation", () => {
  it("shows the code and link to that candidate only", async () => {
    const res = await post({ to: to(A), from: "Gmail Team <forwarding-noreply@google.com>", subject: "(#123456789) Gmail Forwarding Confirmation - Receive Mail from candidate@gmail.example",
      text: "Confirmation code: 123456789\n\nhttps://mail-settings.google.com/mail/vf-%5Bmade-up%5D-xyz\n", message_id: "<conf-1@google.example>" });
    expect(await res.json()).toEqual({ ok: true, extracted: 0, inserted: 0, verifications: 1 });
    const setup = await getInboundSetup(A);
    expect(setup).toMatchObject({ address: to(A), verification: { code: "123456789", confirm_url: "https://mail-settings.google.com/mail/vf-%5Bmade-up%5D-xyz" } });
    expect((await getInboundSetup(B))?.verification).toBeNull();
    const peek = await B.supabase.from("inbound_verifications").select("*");
    expect(peek.data).toEqual([]);
  });
});

describe("job alerts", () => {
  it("adds each job once, matched to the profile, across repeated and overlapping emails", async () => {
    const first = alert(A, "alert-1", [["4100000011", "Senior Data Analyst", "Acme Analytics · Bengaluru, India"], ["4100000012", "Line Cook", "Diner Co · Pune"]]);
    expect(await (await post(first)).json()).toEqual({ ok: true, extracted: 2, inserted: 2 });
    // The same email delivered again, then a new email repeating one job.
    expect(await (await post(first)).json()).toEqual({ ok: true, extracted: 2, inserted: 0 });
    const second = alert(A, "alert-2", [["4100000012", "Line Cook", "Diner Co · Pune"], ["4100000013", "Data Analyst", "Orbit · Remote"]]);
    expect(await (await post(second)).json()).toEqual({ ok: true, extracted: 2, inserted: 1 });

    const feed = await listFound(A, { source: "email" });
    const rows = feed.rows.sort((x, y) => x.external_id.localeCompare(y.external_id));
    expect(rows.map((r) => [r.external_id, r.title, r.company, r.source_type, r.source_id, r.url])).toEqual([
      ["linkedin:4100000011", "Senior Data Analyst", "Acme Analytics", "inbound_email", null, "https://www.linkedin.com/jobs/view/4100000011/"],
      ["linkedin:4100000012", "Line Cook", "Diner Co", "inbound_email", null, "https://www.linkedin.com/jobs/view/4100000012/"],
      ["linkedin:4100000013", "Data Analyst", "Orbit", "inbound_email", null, "https://www.linkedin.com/jobs/view/4100000013/"],
    ]);
    expect(rows[0].match_level).toBe("meets");
    expect(rows[1].match_level).toBe("misses");
    expect(rows.every((r) => r.match_profile_version !== null)).toBe(true);
    expect(rows[0].workplace).toBeNull();
    expect(rows[2].workplace).toBe("remote");
  });

  it("keeps other candidates' jobs apart, and ignores unknown addresses and non-alert senders", async () => {
    expect(await (await post(alert(B, "alert-b", [["4100000011", "Senior Data Analyst", "Acme · Bengaluru"]]))).json()).toEqual({ ok: true, extracted: 1, inserted: 1 });
    expect((await listFound(B, { source: "email" })).rows).toHaveLength(1);
    expect((await listFound(B, { source: "email" })).rows[0].match_level).toBeNull();

    const unknown = alert(A, "alert-x", [["4100000099", "Analyst", "X · Y"]]);
    unknown.items[0].Recipients = ["jh_ffffffffff@inbound.job-hunter.tech"];
    expect(await (await post(unknown)).json()).toEqual({ ok: true, extracted: 0, inserted: 0, ignored: 1 });

    const spam = alert(A, "spam-1", [["4100000098", "Analyst", "X · Y"]]);
    spam.items[0].From = { Name: "Deals", Address: "deals@shop.example" };
    expect(await (await post(spam)).json()).toEqual({ ok: true, extracted: 0, inserted: 0, ignored: 1 });
    expect((await listFound(A, { source: "email" })).rows).toHaveLength(3);
  });

  it("saving an emailed job makes a tracker card labelled as from email", async () => {
    const row = (await listFound(A, { source: "email" })).rows.find((r) => r.external_id === "linkedin:4100000013")!;
    const res = await A.supabase.rpc("save_found_job", { p_found: row.id, p_description: null, p_location: null, p_compensation: null });
    expect(res.error).toBeNull();
    expect((res.data as { application: { source_type: string } }).application.source_type).toBe("inbound_email");
  });
});
