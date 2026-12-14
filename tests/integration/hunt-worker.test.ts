/**
 * Runs against LOCAL Supabase only. The Hunt Agent's preparation worker with the real database:
 * the monthly run count (server-only, reset each month, capped at 25, handed back on failure),
 * drafted answers that never replace the candidate's own, and one job prepared end to end with
 * the provider stood in for. Synthetic data only; no AI provider is called.
 */
import { readFileSync } from "node:fs";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { parseImportedResult } from "@/lib/ai/handoff";
import { addJob } from "@/lib/services/applications";
import { buildCv, getCvBuildState } from "@/lib/services/cv-generate";
import { listDocuments } from "@/lib/services/documents";
import { approveDocument } from "@/lib/services/documents";
import { listQueue } from "@/lib/services/hunt-page";
import { adaptApplicationPackage, getAgentQuota, getHostedQuota, prepareApplicationPackage, runBatchHunt, setHostedAgreed, type HuntDeps } from "@/lib/services/hunt";
import { addInferredAnswer, confirmInferredAnswer, listAnswers, saveAnswer } from "@/lib/services/prep";
import type { Ctx } from "@/lib/services/types";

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

async function makeUser(): Promise<Ctx> {
  const email = `test-${randomUUID()}@example.test`;
  const password = randomUUID();
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const supabase = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  const signIn = await supabase.auth.signInWithPassword({ email, password });
  if (signIn.error) throw signIn.error;
  return { supabase, userId: data.user.id };
}

const claim = (userId: string, secret = CRON, client: SupabaseClient = anon) => client.rpc("hunt_claim_run", { p_secret: secret, p_user: userId });
const release = (userId: string, period: string, secret = CRON) => anon.rpc("hunt_release_run", { p_secret: secret, p_user: userId, p_period_start: period });
const setRuns = async (userId: string, runs: number, period: string) => {
  const { error } = await admin.from("accounts").update({ monthly_agent_runs: runs, quota_period_start: period }).eq("user_id", userId);
  if (error) throw error;
};
const thisMonth = () => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString(); };

let A: Ctx;
let B: Ctx;
beforeAll(async () => {
  const { error } = await admin.from("alert_cron_keys").insert({ key_hash: "\\x" + createHash("sha256").update(CRON).digest("hex") });
  if (error) throw error;
  [A, B] = await Promise.all([makeUser(), makeUser()]);
  const pv = await admin.from("profile_versions").insert({
    user_id: A.userId, version: 1, status: "approved", approved_at: new Date().toISOString(),
    data: {
      full_name: "Asha Example", headline: "Product manager", location: "Pune", skills: ["SQL"],
      facts: [
        { id: "F1", kind: "achievement", text: "Owned the merchant onboarding roadmap and cut onboarding time from 9 days to 4 days" },
        { id: "F2", kind: "summary", text: "Six years in payments products" },
      ],
    },
    preferences: {},
  });
  if (pv.error) throw pv.error;
});
afterAll(async () => {
  await admin.auth.admin.deleteUser(A.userId);
  await admin.auth.admin.deleteUser(B.userId);
});

describe("monthly agent runs", () => {
  it("only the server, with the cron secret, can claim or hand back a run", async () => {
    expect((await claim(A.userId, "wrong".repeat(10))).error?.message).toMatch(/not allowed/);
    // A signed-in candidate cannot call it even with the right secret, nor write the count.
    expect((await claim(A.userId, CRON, A.supabase)).error).not.toBeNull();
    expect((await A.supabase.rpc("hunt_release_run", { p_secret: CRON, p_user: A.userId, p_period_start: thisMonth() })).error).not.toBeNull();
    const write = await A.supabase.from("accounts").update({ monthly_agent_runs: 0 }).eq("user_id", A.userId).select("user_id");
    expect(write.data ?? []).toHaveLength(0);
  });

  it("counts up, resets in a new month, stops at 25 and hands back within the same month", async () => {
    await setRuns(B.userId, 0, thisMonth());
    const first = (await claim(B.userId)).data;
    expect(first).toMatchObject({ ok: true, runs: 1, cap: 25 });

    await setRuns(B.userId, 25, "2026-01-01T00:00:00Z");
    const afterReset = (await claim(B.userId)).data;
    expect(afterReset).toMatchObject({ ok: true, runs: 1 });
    expect(new Date(afterReset.period_start).toISOString()).toBe(thisMonth());

    await setRuns(B.userId, 25, thisMonth());
    expect((await claim(B.userId)).data).toMatchObject({ ok: false, runs: 25 });
    expect((await B.supabase.from("accounts").select("monthly_agent_runs").single()).data?.monthly_agent_runs).toBe(25);

    expect((await release(B.userId, thisMonth())).data).toBe(true);
    expect((await release(B.userId, "2026-01-01T00:00:00Z")).data).toBe(false);
    await setRuns(B.userId, 0, thisMonth());
    expect((await release(B.userId, thisMonth())).data).toBe(false);
    expect((await getAgentQuota(B)).runs).toBe(0);
  });

  it("counts quarters, refuses any other cost and does not go past the cap", async () => {
    const part = (p_cost: number) => anon.rpc("hunt_claim_run", { p_secret: CRON, p_user: B.userId, p_cost });
    await setRuns(B.userId, 24.5, thisMonth());
    expect((await claim(B.userId)).data).toMatchObject({ ok: false, runs: 24.5 });
    expect((await part(0.25)).data).toMatchObject({ ok: true, runs: 24.75 });
    expect((await part(0.25)).data).toMatchObject({ ok: true, runs: 25 });
    expect((await part(0.25)).data).toMatchObject({ ok: false, runs: 25 });
    for (const bad of [0, -1, 0.1]) expect((await part(bad)).error?.message).toMatch(/unknown run cost/);
    expect((await anon.rpc("hunt_release_run", { p_secret: CRON, p_user: B.userId, p_period_start: thisMonth(), p_cost: 0.25 })).data).toBe(true);
    expect(await getAgentQuota(B)).toMatchObject({ runs: 24.75, remaining: 0.25 });
    // A signed-in candidate cannot call the new form either.
    expect((await B.supabase.rpc("hunt_claim_run", { p_secret: CRON, p_user: B.userId, p_cost: 0.25 })).error).not.toBeNull();
  });

  it("two runs at once cannot both take the last one", async () => {
    await setRuns(B.userId, 24, thisMonth());
    const both = await Promise.all([claim(B.userId), claim(B.userId)]);
    expect(both.map((r) => r.data.ok).sort()).toEqual([false, true]);
  });
});

describe("runs on Job Hunter's key", () => {
  const hosted = (userId: string, p_cost = 1, secret = CRON, client: SupabaseClient = anon) => client.rpc("hosted_claim_run", { p_secret: secret, p_user: userId, p_cost });
  const set = async (userId: string, v: object) => expect((await admin.from("accounts").update(v).eq("user_id", userId)).error).toBeNull();
  const today = new Date().toISOString().slice(0, 10);
  const calls = async () => (await admin.from("hosted_ai_days").select("calls").eq("day", today).maybeSingle()).data?.calls ?? 0;

  it("only the server can claim, and candidates cannot write the counts or read everyone's", async () => {
    expect((await hosted(A.userId, 1, "wrong".repeat(10))).error?.message).toMatch(/not allowed/);
    expect((await hosted(A.userId, 1, CRON, A.supabase)).error).not.toBeNull();
    expect((await A.supabase.rpc("hosted_release_run", { p_secret: CRON, p_user: A.userId, p_period_start: thisMonth() })).error).not.toBeNull();
    expect((await A.supabase.from("accounts").update({ hosted_ai_used: 0, hosted_ai_agreed_at: new Date().toISOString() }).eq("user_id", A.userId).select("user_id")).data ?? []).toHaveLength(0);
    for (const c of [anon, A.supabase]) expect((await c.from("hosted_ai_days").select("calls")).error).not.toBeNull();
    expect((await anon.rpc("set_hosted_ai_agreed", { p_agreed: true })).error).not.toBeNull();
  });

  it("needs the candidate's agreement, which they can take back", async () => {
    const before = await calls();
    expect((await hosted(B.userId)).data).toMatchObject({ ok: false, reason: "consent", runs: 0 });
    await setHostedAgreed(B, true);
    expect((await getHostedQuota(B))).toMatchObject({ agreed: true, remaining: 5, cap: 5 });
    expect((await getHostedQuota(A)).agreed).toBe(false); // only their own
    expect((await hosted(B.userId)).data).toMatchObject({ ok: true, runs: 1, cap: 5 });
    await setHostedAgreed(B, false);
    expect((await hosted(B.userId)).data).toMatchObject({ ok: false, reason: "consent" });
    await setHostedAgreed(B, true);
    expect(await calls()).toBeGreaterThanOrEqual(before + 1);
  });

  it("stops at 5 a month, resets in a new one, and a run handed back still counts as a call", async () => {
    await set(B.userId, { hosted_ai_used: 4.75, hosted_ai_calls: 6, hosted_ai_period_start: thisMonth() });
    expect((await hosted(B.userId)).data).toMatchObject({ ok: false, reason: "month", runs: 4.75 });
    expect((await hosted(B.userId, 0.25)).data).toMatchObject({ ok: true, runs: 5 });
    expect((await anon.rpc("hosted_release_run", { p_secret: CRON, p_user: B.userId, p_period_start: thisMonth(), p_cost: 0.25 })).data).toBe(true);
    const row = await B.supabase.from("accounts").select("hosted_ai_used, hosted_ai_calls, monthly_agent_runs").single();
    expect(row.data).toMatchObject({ hosted_ai_used: 4.75, hosted_ai_calls: 7 });
    for (const bad of [0, -1, 2]) expect((await hosted(B.userId, bad)).error?.message).toMatch(/unknown run cost/);

    await set(B.userId, { hosted_ai_used: 0, hosted_ai_calls: 20 });
    expect((await hosted(B.userId)).data).toMatchObject({ ok: false, reason: "month" });
    expect((await getHostedQuota(B)).remaining).toBe(0);

    await set(B.userId, { hosted_ai_used: 5, hosted_ai_calls: 20, hosted_ai_period_start: "2026-01-01T00:00:00Z" });
    expect((await hosted(B.userId)).data).toMatchObject({ ok: true, runs: 1 });
  });

  it("stops everyone at the day's limit, even when two arrive together", async () => {
    await set(B.userId, { hosted_ai_used: 0, hosted_ai_calls: 0 });
    const was = await calls();
    try {
      expect((await admin.from("hosted_ai_days").upsert({ day: today, calls: 99 })).error).toBeNull();
      const both = await Promise.all([hosted(B.userId), hosted(B.userId)]);
      expect(both.map((r) => r.data.reason ?? "ok").sort()).toEqual(["busy", "ok"]);
      expect((await getHostedQuota(B)).runs).toBe(1); // the refused one was not counted
    } finally {
      await admin.from("hosted_ai_days").update({ calls: was }).eq("day", today);
    }
  });
});

describe("the one free CV build", () => {
  const take = (userId: string, secret = CRON, client: SupabaseClient = anon) => client.rpc("consume_free_cv_build", { p_secret: secret, p_user_id: userId });
  const back = (userId: string, secret = CRON, client: SupabaseClient = anon) => client.rpc("release_free_cv_build", { p_secret: secret, p_user_id: userId });
  const today = new Date().toISOString().slice(0, 10);
  const calls = async () => (await admin.from("hosted_ai_days").select("calls").eq("day", today).maybeSingle()).data?.calls ?? 0;
  const row = async (c: Ctx) => (await c.supabase.from("accounts").select("free_cv_builds_used, hosted_ai_calls").single()).data!;
  let C: Ctx;
  beforeAll(async () => { C = await makeUser(); });
  afterAll(async () => { await admin.auth.admin.deleteUser(C.userId); });

  it("can be taken or handed back only by the server, after the candidate agrees", async () => {
    for (const f of [take, back]) {
      expect((await f(C.userId, "wrong".repeat(10))).error?.message).toMatch(/not allowed/);
      expect((await f(C.userId, CRON, C.supabase)).error).not.toBeNull();
    }
    expect((await C.supabase.from("accounts").update({ free_cv_builds_used: 0 }).eq("user_id", C.userId).select("user_id")).data ?? []).toHaveLength(0);
    expect((await take(C.userId)).error?.message).toMatch(/consent needed/);
    expect(await row(C)).toEqual({ free_cv_builds_used: 0, hosted_ai_calls: 0 });
    expect((await admin.from("accounts").update({ free_cv_builds_used: -1 }).eq("user_id", C.userId)).error?.message).toMatch(/free_cv_builds_nonneg/);
  });

  it("is free once even when two arrive together, and a failed one is handed back but still counts as a call", async () => {
    await setHostedAgreed(C, true);
    const before = await calls();
    const both = await Promise.all([take(C.userId), take(C.userId)]);
    expect(both.map((r) => r.data).sort()).toEqual([false, true]);
    expect(await row(C)).toEqual({ free_cv_builds_used: 1, hosted_ai_calls: 1 });
    expect((await back(C.userId)).data).toBe(true);
    expect((await back(C.userId)).data).toBe(false); // never below 0
    expect(await row(C)).toEqual({ free_cv_builds_used: 0, hosted_ai_calls: 1 });
    expect(await calls()).toBe(before + 1);
  });

  it("stops at the candidate's and everyone's call limits without being used", async () => {
    const was = await calls();
    const set = (v: object) => admin.from("accounts").update(v).eq("user_id", C.userId);
    try {
      await set({ hosted_ai_calls: 20 });
      expect((await take(C.userId)).error?.message).toMatch(/hosted ai busy/);
      await set({ hosted_ai_calls: 0 });
      await admin.from("hosted_ai_days").upsert({ day: today, calls: 100 });
      expect((await take(C.userId)).error?.message).toMatch(/hosted ai busy/);
      expect((await row(C)).free_cv_builds_used).toBe(0);
    } finally {
      await admin.from("hosted_ai_days").upsert({ day: today, calls: was });
    }
  });

  it("makes a draft profile once, then a request for the candidate's own AI app", async () => {
    const intake = { mode: "guided", fullName: "Asha Example", targetRole: "Product manager", roles: [{ title: "Analyst", company: "Beta Foods", start: "Jan 2021", end: "Present", notes: "made weekly sales reports" }], skills: "SQL" };
    const raw = JSON.stringify({ roles: [{ role: "R1", bullets: [{ text: "Made weekly sales reports", fact_ids: ["F2"] }] }], skills: [] });
    const completeHosted = vi.fn(async () => ({ provider: "gemini" as const, model: "m", raw, parsed: { ok: false as const, error: "" } }));
    const deps = { anon, cronSecret: CRON, hosted: () => true, enabled: () => false, completeHosted };
    expect(await buildCv(C, { intake }, deps)).toMatchObject({ status: "built", by: "hosted" });
    const draft = await C.supabase.from("profile_versions").select("status, data, preferences").single();
    expect(draft.data).toMatchObject({ status: "draft", data: { full_name: "Asha Example", skills: ["SQL"] }, preferences: { desired_roles: "Product manager" } });
    expect(await getCvBuildState(C)).toMatchObject({ used: 1, agreed: true, hasDraft: true });
    expect(await buildCv(C, { intake }, deps)).toMatchObject({ status: "handoff", reason: "used" });
    expect(completeHosted).toHaveBeenCalledTimes(1);
  });
});

describe("drafted answers", () => {
  it("never replace a saved answer, and become the candidate's when confirmed or saved", async () => {
    await saveAnswer(A, { question: "What is your notice period?", answer: "30 days" });
    expect(await addInferredAnswer(A, { question: "what is your notice period?", answer: "Immediately", fact_ids: [] })).toBe("exists");
    expect(await addInferredAnswer(A, { question: "Do you have SQL experience?", answer: "Yes", fact_ids: ["F2"] })).toBe("added");

    const list = await listAnswers(A);
    expect(list.find((a) => a.question === "What is your notice period?")).toMatchObject({ answer: "30 days", confidence: "verified" });
    const drafted = list.find((a) => a.question === "Do you have SQL experience?")!;
    expect(drafted.confidence).toBe("inferred");

    // Someone else cannot confirm it.
    await expect(confirmInferredAnswer(B, drafted.id, "Hijacked")).rejects.toThrow(/no longer exists/);
    await confirmInferredAnswer(A, drafted.id, "Yes, daily for six years.");
    expect((await listAnswers(A)).find((a) => a.id === drafted.id)).toMatchObject({ answer: "Yes, daily for six years.", confidence: "verified" });

    expect(await addInferredAnswer(A, { question: "Why this team?", answer: "[why]", fact_ids: [] })).toBe("added");
    const other = (await listAnswers(A)).find((a) => a.question === "Why this team?")!;
    await saveAnswer(A, { question: other.question, answer: "Because of the product." }, other.id);
    expect((await listAnswers(A)).find((a) => a.id === other.id)?.confidence).toBe("verified");
  });
});

describe("one job end to end", () => {
  it("drafts on the candidate's key, labels the drafts, keeps new answers inferred and moves the card to Ready", async () => {
    await setRuns(A.userId, 0, thisMonth());
    const { job } = await addJob(A, { title: "Product Manager", company: "Acme Pay", location: "Pune", description: "Own merchant onboarding and activation." });
    const raw = JSON.stringify({
      ...JSON.parse(readFileSync("fixtures/sample-ai-reply.json", "utf8")),
      request_id: randomUUID(), // a model that copied the id wrongly; the worker ties the reply to its own request
      answers: [
        { question: "What is your notice period?", answer: "Immediately" },
        { question: "Have you built onboarding flows?", answer: "Yes: I cut onboarding time from 9 days to 4 days.", fact_ids: ["F1"] },
      ],
    });
    const complete = vi.fn(async () => ({ provider: "gemini" as const, model: "gemini-served", raw, parsed: parseImportedResult(raw) }));
    const deps: HuntDeps = {
      enabled: () => true, anon, cronSecret: CRON, complete,
      listAiConnections: async () => [{ provider: "gemini", key_hint: "...abcd", default_model: "gemini-3.5-flash-lite", is_valid: true, verified_at: new Date().toISOString(), updated_at: new Date().toISOString() }],
    };
    const r = await prepareApplicationPackage(A, { jobId: job.id, questions: ["What is your notice period?", "Have you built onboarding flows?"] }, deps);
    expect(r).toMatchObject({ status: "prepared", documents: "imported", runs: { used: 1, cap: 25 }, answers: { reused: 1, drafted: 1 } });

    const docs = (await listDocuments(A, job.id)).rows;
    expect(docs.map((d) => d.kind).sort()).toEqual(["cover_letter", "cv_wording"]);
    expect(docs.every((d) => d.status === "draft" && d.reported_provider === "gemini (own key)" && d.handoff_request_id)).toBe(true);
    // The invented claims in the sample reply are still flagged for the candidate.
    const wording = docs.find((d) => d.kind === "cv_wording")!;
    expect("items" in wording.content && wording.content.items.some((i) => i.checks.some((c) => c.severity === "block"))).toBe(true);

    const answers = await listAnswers(A);
    expect(answers.find((a) => a.question === "What is your notice period?")?.answer).toBe("30 days");
    expect(answers.find((a) => a.question === "Have you built onboarding flows?")?.confidence).toBe("inferred");
    const card = await A.supabase.from("applications").select("stage").eq("job_id", job.id).single();
    expect(card.data?.stage).toBe("preparing");
    expect((await getAgentQuota(A)).runs).toBe(1);
  });

  it("hands the run back when the provider fails, and falls back to a handoff request without a key", async () => {
    await setRuns(A.userId, 3, thisMonth());
    const { job } = await addJob(A, { title: "Analyst", company: "Beta Co", description: "SQL." });
    const { ByokProviderError } = await import("@/lib/ai/byok-router");
    const failing: HuntDeps = {
      enabled: () => true, anon, cronSecret: CRON,
      complete: vi.fn(async () => { throw new ByokProviderError("timeout", null, "timed out"); }),
      listAiConnections: async () => [{ provider: "openai", key_hint: "...abcd", default_model: "gpt-6-luna", is_valid: true, verified_at: null, updated_at: new Date().toISOString() }],
    };
    await expect(prepareApplicationPackage(A, { jobId: job.id }, failing)).rejects.toThrow(/did not answer in time/);
    expect((await getAgentQuota(A)).runs).toBe(3);

    const r = await prepareApplicationPackage(A, { jobId: job.id }, { enabled: () => true, anon, cronSecret: CRON, listAiConnections: async () => [] });
    expect(r.status).toBe("handoff");
    if (r.status === "handoff") {
      expect(r.text).toContain(r.requestId);
      const req = await A.supabase.from("handoff_requests").select("job_id").eq("id", r.requestId).single();
      expect(req.data?.job_id).toBe(job.id);
    }
    expect((await getAgentQuota(A)).runs).toBe(3);
  });
});

describe("adapting a similar package", () => {
  it("is offered on the queue, copies the accepted wording as new drafts and leaves the earlier application alone", async () => {
    await setRuns(A.userId, 0, thisMonth());
    const profileFacts = { skills: ["SQL"], facts: (await admin.from("profile_versions").select("data").eq("user_id", A.userId).single()).data!.data.facts };
    const key = async () => [{ provider: "gemini" as const, key_hint: "...abcd", default_model: "m", is_valid: true, verified_at: new Date().toISOString(), updated_at: new Date().toISOString() }];
    const answering = (raw: string): HuntDeps => ({ enabled: () => true, anon, cronSecret: CRON, listAiConnections: key, complete: vi.fn(async () => ({ provider: "gemini" as const, model: "m", raw, parsed: parseImportedResult(raw) })) });
    const F1 = "Owned the merchant onboarding roadmap and cut onboarding time from 9 days to 4 days";
    const donorJob = (await addJob(A, { title: "Growth Manager", company: "Donor Co", description: "SQL. Own growth." })).job;
    await prepareApplicationPackage(A, { jobId: donorJob.id }, answering(JSON.stringify({
      suggestions: [
        { original: F1, proposed: "Cut merchant onboarding time from 9 days to 4 days", fact_ids: ["F1"], reason: "Focus" },
        { original: "Six years in payments products", proposed: "Not accepted", fact_ids: ["F2"], reason: "" },
      ],
      cover_letter: { text: "I would like to join Donor Co.", fact_ids: ["F1"] },
    })));
    const before = (await listDocuments(A, donorJob.id)).rows;
    await approveDocument(A, before.find((x) => x.kind === "cv_wording")!.id, [0]);
    const snapshot = JSON.stringify((await listDocuments(A, donorJob.id)).rows);
    const donorApp = (await A.supabase.from("applications").select("id").eq("job_id", donorJob.id).single()).data!.id;

    const target = (await addJob(A, { title: "Senior Growth Manager", company: "Target Co", description: "SQL. Launch in Pune." })).job;
    const item = (await listQueue(A, null, profileFacts)).items.find((i) => i.jobId === target.id);
    expect(item?.donorPackage).toEqual({ donorApplicationId: donorApp, donorCompany: "Donor Co", donorTitle: "Growth Manager", similarityPct: 100 });
    expect((await listQueue(A, null)).items.find((i) => i.jobId === target.id)?.donorPackage).toBeNull();

    // Another candidate cannot start from it.
    await expect(adaptApplicationPackage(B, { targetJobId: target.id, donorApplicationId: donorApp }, answering("{}"))).rejects.toThrow();

    const r = await adaptApplicationPackage(A, { targetJobId: target.id, donorApplicationId: donorApp }, answering(JSON.stringify({
      suggestions: [], cover_letter: { text: "Target Co is growing. I also wrote this for Donor Co.", fact_ids: ["F1"] },
    })));
    expect(r).toMatchObject({ status: "prepared", documents: "imported", runs: { used: 1.25 } });
    const docs = (await listDocuments(A, target.id)).rows;
    expect(docs.map((x) => x.status)).toEqual(["draft", "draft"]); // no approval is carried over
    expect(docs.every((x) => x.content.adapted_from?.company === "Donor Co")).toBe(true);
    const wording = docs.find((x) => x.kind === "cv_wording")!.content;
    expect("items" in wording && wording.items.map((i) => i.proposed)).toEqual(["Cut merchant onboarding time from 9 days to 4 days"]);
    const letter = docs.find((x) => x.kind === "cover_letter")!;
    expect("text" in letter.content && letter.content.checks.some((x) => x.message.startsWith("Still names Donor Co"))).toBe(true);
    const app = (await A.supabase.from("applications").select("id, stage").eq("job_id", target.id).single()).data!;
    expect(app.stage).toBe("preparing");
    expect(JSON.stringify((await listDocuments(A, donorJob.id)).rows)).toBe(snapshot);
    expect((await getAgentQuota(A)).runs).toBe(1.25);
  });
});

describe("batch", () => {
  it("retries a job whose provider call failed, and leaves out prepared and handed-off ones", async () => {
    await setRuns(A.userId, 0, thisMonth());
    const pv = await admin.from("profile_versions").select("id").eq("user_id", A.userId).single();
    const src = await admin.from("job_sources").insert({ user_id: A.userId, provider: "lever", board: "batch-test", company: "Batch Co" }).select("id").single();
    if (src.error) throw src.error;
    const found = await admin.from("found_jobs").insert({
      user_id: A.userId, source_id: src.data.id, external_id: "b-1", title: "Product Manager", company: "Batch Co", url: "https://jobs.lever.co/batch-test/b-1",
      summary: "Own onboarding.", match_level: "meets", match_profile_version: pv.data!.id, match: { level: "meets", criteria: [], to_check: 0 },
    });
    if (found.error) throw found.error;
    const { ByokProviderError } = await import("@/lib/ai/byok-router");
    const { saveFound } = await import("@/lib/services/sources");
    const key = { provider: "gemini" as const, key_hint: "...abcd", default_model: "m", is_valid: true, verified_at: new Date().toISOString(), updated_at: new Date().toISOString() };
    const offline = async () => { throw new Error("no board in tests"); };
    const base: HuntDeps = { enabled: () => true, anon, cronSecret: CRON, saveFound: (c, id) => saveFound(c, id, offline as never) };

    const failed = await runBatchHunt(A, {}, { ...base, listAiConnections: async () => [key], complete: vi.fn(async () => { throw new ByokProviderError("upstream", 503, "HTTP 503"); }) });
    expect(failed).toMatchObject({ processed: 1, succeeded: 0 });
    expect(failed.errors).toHaveLength(1);

    // It already has a handoff request (made for the failed call), so without a key there is nothing new to make.
    expect((await runBatchHunt(A, {}, { ...base, listAiConnections: async () => [] })).processed).toBe(0);

    const raw = readFileSync("fixtures/sample-ai-reply.json", "utf8");
    const working: HuntDeps = { ...base, listAiConnections: async () => [key], complete: vi.fn(async () => ({ provider: "gemini" as const, model: "m", raw, parsed: parseImportedResult(raw) })) };
    expect(await runBatchHunt(A, {}, working)).toMatchObject({ processed: 1, succeeded: 1 });
    expect((await runBatchHunt(A, {}, working)).processed).toBe(0);
    expect((await getAgentQuota(A)).runs).toBe(1);
    const cards = await A.supabase.from("jobs").select("id").eq("company", "Batch Co");
    expect(cards.data).toHaveLength(1);
  });
});
