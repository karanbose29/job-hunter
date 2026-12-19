/**
 * The Hunt Agent's preparation worker, with every database and provider call stood in for.
 * Synthetic data only.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { ByokProviderError } from "@/lib/ai/byok-router";
import { parseImportedResult, type HandoffRequest } from "@/lib/ai/handoff";
import { findBestDonorPackage, similarityPct, type DonorPackage } from "@/lib/fit/match";
import type { AiConnection } from "@/lib/services/ai-connections";
import {
  ADAPT_RUN, HuntUpstreamError, QuotaExceededError, adaptApplicationPackage, buildHuntPrompt, newInPosting, huntFailure, pickConnection, prepareApplicationPackage,
  quotaState, rankCandidates, resolveQuestions, reusableLines, runBatchHunt, type Candidate, type Claim, type Donor, type HuntDeps,
} from "@/lib/services/hunt";
import type { SavedAnswer } from "@/lib/services/prep";
import { UserError, type Ctx } from "@/lib/services/types";

const USER = "11111111-1111-4111-8111-111111111111";
const JOB = "22222222-2222-4222-8222-222222222222";
const APP = "33333333-3333-4333-8333-333333333333";
const REQ = "44444444-4444-4444-8444-444444444444";
const ctx = { supabase: {} as never, userId: USER } as Ctx;
const SAMPLE = readFileSync("fixtures/sample-ai-reply.json", "utf8");

const profile = {
  id: "pv-1",
  data: {
    full_name: "Asha Example", email: "", phone: "", headline: "Product manager", location: "Pune", years_experience: 6, skills: ["SQL"],
    facts: [
      { id: "F1", kind: "achievement" as const, text: "Cut onboarding time from 9 days to 4 days" },
      { id: "F2", kind: "summary" as const, text: "Six years in payments products" },
    ],
  },
  preferences: {},
};
const request: HandoffRequest = {
  id: REQ, job_id: JOB, profile_version_id: "pv-1", package_version: "handoff_v2",
  job_snapshot: { title: "Product Manager", company: "Acme Pay", location: "Pune", description: "Own onboarding." },
  profile_header: { full_name: null, headline: "Product manager", years_experience: 6, skills: ["SQL"] },
  facts: profile.data.facts, include_contact: false, inputs_sha256: "x", created_at: "2026-12-13T00:00:00Z",
};
const conn = (provider: AiConnection["provider"], verified_at: string | null, is_valid = true): AiConnection =>
  ({ provider, key_hint: "...abcd", default_model: "m", is_valid, verified_at, updated_at: "2026-12-01T00:00:00Z" });
const answer = (question: string, confidence: SavedAnswer["confidence"], text = "My answer"): SavedAnswer =>
  ({ id: crypto.randomUUID(), question, answer: text, fact_ids: [], confidence, created_at: "", updated_at: "" });

/** A reply carrying the sample suggestions and cover letter plus drafted answers. */
function reply(answers: { question: string; answer: string; fact_ids?: string[] }[] = []) {
  const raw = JSON.stringify({ ...JSON.parse(SAMPLE), answers });
  return { provider: "gemini" as const, model: "gemini-served", raw, parsed: parseImportedResult(raw), usage: null };
}

/** Stand-ins for everything the worker touches, each recording its calls. */
function deps(over: Partial<HuntDeps> & { runs?: number } = {}) {
  let runs = over.runs ?? 0;
  const claims: string[] = [];
  const d = {
    enabled: () => true,
    getApprovedProfile: vi.fn(async () => profile),
    getJobWithApplication: vi.fn(async () => ({ job: { id: JOB }, application: { id: APP, stage: "saved" } })),
    listAiConnections: vi.fn(async () => [conn("gemini", "2026-12-10T00:00:00Z")]),
    listAnswers: vi.fn(async () => [] as SavedAnswer[]),
    createHandoffRequest: vi.fn(async () => ({ request, text: "PACKAGE TEXT" })),
    complete: vi.fn(async () => reply()),
    importExternalResult: vi.fn(async () => "imported" as const),
    addInferredAnswer: vi.fn(async () => "added" as const),
    moveStage: vi.fn(async () => ({})),
    claimRun: vi.fn(async (_user: string, cost: number): Promise<Claim> => {
      claims.push("claim");
      if (runs + cost > 25) return { ok: false, runs, cap: 25, period_start: "2026-12-01T00:00:00Z" };
      runs += cost;
      return { ok: true, runs, cap: 25, period_start: "2026-12-01T00:00:00Z" };
    }),
    releaseRun: vi.fn(async (_user: string, _period: string, cost: number) => { runs -= cost; }),
    markKeyInvalid: vi.fn(async () => {}),
    ...over,
  };
  return { d: d as unknown as HuntDeps & typeof d, runs: () => runs };
}

describe("quota", () => {
  it("counts runs from this month and resets a count from an earlier month", () => {
    const now = new Date("2026-12-13T10:00:00Z");
    expect(quotaState({ monthly_agent_runs: 7, quota_period_start: "2026-12-01T00:00:00Z" }, now))
      .toMatchObject({ runs: 7, remaining: 18, cap: 25, resetsAt: "2027-01-01T00:00:00.000Z" });
    const rolled = quotaState({ monthly_agent_runs: 25, quota_period_start: "2026-11-01T00:00:00Z" }, now);
    expect(rolled).toMatchObject({ runs: 0, remaining: 25, periodStart: "2026-12-01T00:00:00.000Z" });
    // The first moment of a new month already counts as the new period.
    expect(quotaState({ monthly_agent_runs: 25, quota_period_start: "2026-12-01T00:00:00Z" }, new Date("2027-01-01T00:00:00Z")).remaining).toBe(25);
  });

  it("stops at 25 runs with a QuotaExceededError, before anything is sent", async () => {
    const { d } = deps({ runs: 25 });
    const err = await prepareApplicationPackage(ctx, { jobId: JOB }, d).catch((e) => e);
    expect(err).toBeInstanceOf(QuotaExceededError);
    expect(err.message).toMatch(/all 25 agent runs/);
    expect(err.message).toMatch(/Ask your own AI app/);
    expect(d.complete).not.toHaveBeenCalled();
    expect(huntFailure(err).status).toBe(429);
  });

  it("counts a successful run once and hands back a run whose provider call failed", async () => {
    const ok = deps({ runs: 3 });
    const r = await prepareApplicationPackage(ctx, { jobId: JOB }, ok.d);
    expect(r).toMatchObject({ status: "prepared", runs: { used: 4, cap: 25 } });
    expect(ok.runs()).toBe(4);

    const bad = deps({ runs: 3, complete: vi.fn(async () => { throw new ByokProviderError("quota", 429, "HTTP 429"); }) });
    const err = await prepareApplicationPackage(ctx, { jobId: JOB }, bad.d).catch((e) => e);
    expect(err).toBeInstanceOf(HuntUpstreamError);
    expect(huntFailure(err).status).toBe(422);
    expect(bad.d.releaseRun).toHaveBeenCalledWith(USER, "2026-12-01T00:00:00Z", 1);
    expect(bad.runs()).toBe(3);
    expect(bad.d.markKeyInvalid).not.toHaveBeenCalled();
  });

  it("marks a key the provider rejected as not valid", async () => {
    const { d } = deps({ complete: vi.fn(async () => { throw new ByokProviderError("auth", 401, "HTTP 401"); }) });
    await expect(prepareApplicationPackage(ctx, { jobId: JOB }, d)).rejects.toThrow(/rejected this key/);
    expect(d.markKeyInvalid).toHaveBeenCalledWith(USER, "gemini");
  });

  it("uses a reply that cites a heading beside its facts, and imports only the ids", async () => {
    const raw = JSON.stringify({ suggestions: [{ original: "", proposed: "Cut onboarding time from 9 days to 4 days", fact_ids: ["F1 [achievement]", "Skills"] }], cover_letter: { text: "Dear team", fact_ids: ["F1, F2"] } });
    const { d, runs } = deps({ complete: vi.fn(async () => ({ provider: "gemini" as const, model: "m", raw, parsed: parseImportedResult(raw) })) });
    await prepareApplicationPackage(ctx, { jobId: JOB }, d);
    expect(runs()).toBe(1);
    const sent = JSON.parse(vi.mocked(d.importExternalResult!).mock.calls[0][2]);
    expect(sent.suggestions[0].fact_ids).toEqual(["F1"]);
    expect(sent.cover_letter.fact_ids).toEqual(["F1", "F2"]);
  });

  it("hands back the run when the reply is not usable", async () => {
    const raw = "no json here";
    const { d, runs } = deps({ complete: vi.fn(async () => ({ provider: "gemini" as const, model: "m", raw, parsed: parseImportedResult(raw) })) });
    await expect(prepareApplicationPackage(ctx, { jobId: JOB }, d)).rejects.toBeInstanceOf(HuntUpstreamError);
    expect(runs()).toBe(0);
    expect(d.importExternalResult).not.toHaveBeenCalled();
  });
});

describe("memory first", () => {
  it("reuses saved answers and sends only new questions to the AI", async () => {
    const saved = [answer("What is your notice period?", "verified", "30 days"), answer("Why do you want to work here?", "inferred")];
    const res = resolveQuestions(["what is your notice period", "Why do you want to work here?", "Do you have SQL experience?", "Do you have SQL experience"], saved);
    expect(res.known.map((k) => k.answer.answer)).toEqual(["30 days"]);
    expect(res.pending).toHaveLength(1);
    expect(res.fresh).toEqual(["Do you have SQL experience?"]);

    const { d } = deps({ listAnswers: vi.fn(async () => saved) });
    await prepareApplicationPackage(ctx, { jobId: JOB, questions: ["What is your notice period?", "Do you have SQL experience?"] }, d);
    const prompt = vi.mocked(d.complete).mock.calls[0][0].userPrompt;
    expect(prompt).toContain("Q1: Do you have SQL experience?");
    expect(prompt).not.toContain("notice period?");
    expect(buildHuntPrompt(request, [])).not.toContain("SCREENING QUESTIONS");
    expect(buildHuntPrompt(request, [])).toContain("Never return a line that reads the same as my fact");
    expect(buildHuntPrompt(request, [])).toContain("a note of about 120 words to Acme Pay");
  });

  it("keeps drafted answers as inferred and never replaces a verified one", async () => {
    const saved = [answer("What is your notice period?", "verified", "30 days")];
    const { d } = deps({
      listAnswers: vi.fn(async () => saved),
      complete: vi.fn(async () => reply([
        // The model answers an already-answered question too; it must be ignored.
        { question: "What is your notice period?", answer: "Immediately" },
        { question: "do you have sql experience", answer: "Yes, six years.", fact_ids: ["F2", "F9"] },
      ])),
    });
    const r = await prepareApplicationPackage(ctx, { jobId: JOB, questions: ["What is your notice period?", "Do you have SQL experience?"] }, d);
    expect(d.addInferredAnswer).toHaveBeenCalledTimes(1);
    expect(d.addInferredAnswer).toHaveBeenCalledWith(ctx, { question: "Do you have SQL experience?", answer: "Yes, six years.", fact_ids: ["F2"] });
    expect(r).toMatchObject({ status: "prepared", answers: { reused: 1, drafted: 1, notSaved: 0 } });
  });

  it("counts a draft the database kept out (already saved meanwhile) as not saved", async () => {
    const { d } = deps({
      complete: vi.fn(async () => reply([{ question: "Q one?", answer: "A" }])),
      addInferredAnswer: vi.fn(async () => "exists" as const),
    });
    const r = await prepareApplicationPackage(ctx, { jobId: JOB, questions: ["Q one?", "Q two?"] }, d);
    expect(r).toMatchObject({ answers: { drafted: 0, notSaved: 2 } });
  });

  it("saves the drafts against the request made for them, labelled as the candidate's own key", async () => {
    const { d } = deps();
    await prepareApplicationPackage(ctx, { jobId: JOB }, d);
    const [, jobId, raw, provider, opts] = vi.mocked(d.importExternalResult).mock.calls[0];
    expect(jobId).toBe(JOB);
    expect(JSON.parse(raw).request_id).toBe(REQ);
    expect(provider).toBe("gemini");
    expect(opts).toEqual({ ownKey: true });
    expect(d.moveStage).toHaveBeenCalledWith(ctx, APP, "preparing");
  });

  it("leaves a card that is already past Saved where it is", async () => {
    const { d } = deps({ getJobWithApplication: vi.fn(async () => ({ job: { id: JOB }, application: { id: APP, stage: "applied" } })) as never });
    await prepareApplicationPackage(ctx, { jobId: JOB }, d);
    expect(d.moveStage).not.toHaveBeenCalled();
  });
});

describe("fallback to the handoff panel", () => {
  it("saves a handoff request and uses no run when no key is connected", async () => {
    const { d, runs } = deps({ listAiConnections: vi.fn(async () => []) });
    const r = await prepareApplicationPackage(ctx, { jobId: JOB, questions: ["Why us?"] }, d);
    expect(r).toEqual({ status: "handoff", jobId: JOB, reason: "no_key", requestId: REQ, text: "PACKAGE TEXT", questionsToAnswer: ["Why us?"] });
    expect(d.claimRun).not.toHaveBeenCalled();
    expect(d.complete).not.toHaveBeenCalled();
    expect(runs()).toBe(0);
  });

  it("does the same when the only key failed its last check, or BYOK is off", async () => {
    const invalid = deps({ listAiConnections: vi.fn(async () => [conn("openai", null, false)]) });
    expect(await prepareApplicationPackage(ctx, { jobId: JOB }, invalid.d)).toMatchObject({ status: "handoff", reason: "no_key" });
    const off = deps({ enabled: () => false });
    expect(await prepareApplicationPackage(ctx, { jobId: JOB }, off.d)).toMatchObject({ status: "handoff", reason: "byok_off" });
    expect(off.d.listAiConnections).not.toHaveBeenCalled();
  });

  it("picks the requested provider, else the most recently verified usable key", () => {
    const list = [conn("gemini", "2026-12-01T00:00:00Z"), conn("openai", "2026-12-12T00:00:00Z"), conn("anthropic", "2026-12-13T00:00:00Z", false)];
    expect(pickConnection(list)?.provider).toBe("openai");
    expect(pickConnection(list, "gemini")?.provider).toBe("gemini");
    expect(pickConnection(list, "anthropic")).toBeNull();
  });
});

describe("batch", () => {
  const cand = (id: string, level: "meets" | "partly", toCheck: number, seen = "2026-12-10T00:00:00Z"): Candidate =>
    ({ id, title: `Job ${id}`, company: "Acme", match_level: level, first_seen_at: seen, match: { method: "rules_v1", level, criteria: [], to_check: toCheck } as never });

  it("ranks meets before partly, then fewer points to check", () => {
    const ranked = rankCandidates([cand("a", "partly", 0), cand("b", "meets", 2), cand("c", "meets", 0)]);
    expect(ranked.map((c) => c.id)).toEqual(["c", "b", "a"]);
  });

  it("puts jobs a sort-lower rule names after others that fit as well, never above a better fit", () => {
    const rule = { id: "r", kind: "company" as const, value: "Swiggy", match_key: "swiggy", created_at: "" };
    const at = (c: Candidate, company: string) => ({ ...c, company });
    const rows = [at(cand("sw", "meets", 0, "2026-12-12T00:00:00Z"), "Swiggy Pvt. Ltd."), at(cand("cr", "meets", 0), "CRED"), at(cand("weak", "meets", 1), "Zepto")];
    expect(rankCandidates(rows).map((c) => c.id)).toEqual(["sw", "cr", "weak"]);
    expect(rankCandidates(rows, [rule]).map((c) => c.id)).toEqual(["cr", "sw", "weak"]);
  });

  it("by fit (the default), puts the highest fit % first and jobs with none last, ahead of the preference order", () => {
    const fit = (c: Candidate, pct: number | null) => ({ ...c, fit_pct: pct });
    const rows = [fit(cand("none", "meets", 0), null), fit(cand("low", "meets", 0), 20), fit(cand("high", "partly", 1), 80), fit(cand("tie", "meets", 0), 80)];
    expect(rankCandidates(rows).map((c) => c.id)).toEqual(["tie", "high", "low", "none"]);
  });

  it("by pay, puts the highest pay key first, then fit % among equals", () => {
    const at = (c: Candidate, pay: number, pct: number | null) => ({ ...c, pay_rank: pay, fit_pct: pct });
    const rows = [at(cand("nopay", "meets", 0), 0, 90), at(cand("usd", "meets", 0), 10_000_000_200_000, 50), at(cand("inr", "meets", 0), 20_000_004_000_000, 10), at(cand("inr2", "meets", 0), 20_000_004_000_000, 60)];
    expect(rankCandidates(rows, [], "pay").map((c) => c.id)).toEqual(["inr2", "inr", "usd", "nopay"]);
    // By fit, pay is ignored.
    expect(rankCandidates(rows, [], "fit").map((c) => c.id)).toEqual(["nopay", "inr2", "usd", "inr"]);
  });

  it("a batch picks the top jobs in the order the candidate chose", async () => {
    const jobs = [{ ...cand("a", "meets", 0), fit_pct: 30, pay_rank: 20_000_009_000_000 }, { ...cand("b", "meets", 0), fit_pct: 90, pay_rank: 0 }];
    const { d } = deps({
      listCandidates: vi.fn(async () => jobs),
      getAgentQuota: vi.fn(async () => ({ runs: 0, cap: 25, remaining: 25, periodStart: "", resetsAt: "" })),
      saveFound: vi.fn(async () => ({ job: { id: JOB } })),
    });
    expect((await runBatchHunt(ctx, { limit: 1 }, d)).items.map((i) => i.foundJobId)).toEqual(["b"]);
    expect((await runBatchHunt(ctx, { limit: 1, sort: "pay" }, d)).items.map((i) => i.foundJobId)).toEqual(["a"]);
    expect(d.listCandidates).toHaveBeenLastCalledWith(ctx, expect.any(String), expect.objectContaining({ sort: "pay" }));
  });

  it("keeps going when one job fails, and reports it", async () => {
    const jobs = ["j1", "j2", "j3"].map((id) => cand(id, "meets", 0));
    const { d } = deps({
      listCandidates: vi.fn(async () => jobs),
      getAgentQuota: vi.fn(async () => ({ runs: 0, cap: 25, remaining: 25, periodStart: "", resetsAt: "" })),
      saveFound: vi.fn(async (_c, id: string) => {
        if (id === "j2") throw new Error("board unreachable with secret details");
        return { job: { id: JOB } };
      }),
    });
    const s = await runBatchHunt(ctx, { limit: 5 }, d);
    expect(s).toMatchObject({ processed: 3, succeeded: 2, skippedQuota: 0, fallbackHandoff: 0 });
    expect(s.errors).toEqual([{ foundJobId: "j2", title: "Job j2", message: expect.stringMatching(/Something went wrong/) }]);
    expect(JSON.stringify(s)).not.toContain("secret details");
  });

  it("never takes more than five, and skips what the monthly runs cannot cover", async () => {
    const jobs = Array.from({ length: 8 }, (_, i) => cand(`j${i}`, "meets", i));
    const { d } = deps({
      runs: 23,
      listCandidates: vi.fn(async () => jobs),
      getAgentQuota: vi.fn(async () => ({ runs: 23, cap: 25, remaining: 2, periodStart: "", resetsAt: "" })),
      saveFound: vi.fn(async () => ({ job: { id: JOB } })),
    });
    const s = await runBatchHunt(ctx, { limit: 50 }, d);
    expect(s.items).toHaveLength(5);
    expect(s).toMatchObject({ processed: 2, succeeded: 2, skippedQuota: 3 });
    expect(d.saveFound).toHaveBeenCalledTimes(2);
  });

  it("stops claiming once a run is refused mid-batch", async () => {
    const jobs = ["j1", "j2", "j3", "j4"].map((id) => cand(id, "meets", 0));
    const { d } = deps({
      runs: 24, // the quota read was stale: it said 25 left
      listCandidates: vi.fn(async () => jobs),
      getAgentQuota: vi.fn(async () => ({ runs: 0, cap: 25, remaining: 25, periodStart: "", resetsAt: "" })),
      saveFound: vi.fn(async () => ({ job: { id: JOB } })),
    });
    const s = await runBatchHunt(ctx, {}, d);
    expect(s.succeeded).toBe(1);
    expect(s.skippedQuota).toBe(3);
    expect(s.errors).toEqual([]);
  });

  it("falls back to handoff requests for every job when no key is connected", async () => {
    const { d } = deps({
      listAiConnections: vi.fn(async () => []),
      listCandidates: vi.fn(async () => [cand("j1", "meets", 0), cand("j2", "partly", 0)]),
      saveFound: vi.fn(async () => ({ job: { id: JOB } })),
    });
    const s = await runBatchHunt(ctx, {}, d);
    expect(s).toMatchObject({ processed: 2, succeeded: 0, fallbackHandoff: 2 });
    expect(d.claimRun).not.toHaveBeenCalled();
  });

  it("refuses before saving anything when no job could be prepared", async () => {
    const { d } = deps({
      getApprovedProfile: vi.fn(async () => ({ ...profile, data: { ...profile.data, facts: [] } })) as never,
      listCandidates: vi.fn(async () => [cand("j1", "meets", 0)]),
      saveFound: vi.fn(async () => ({ job: { id: JOB } })),
    });
    await expect(runBatchHunt(ctx, {}, d)).rejects.toThrow(/no facts/);
    expect(d.saveFound).not.toHaveBeenCalled();
  });

  it("needs an approved profile", async () => {
    const { d } = deps({ getApprovedProfile: vi.fn(async () => null) as never });
    await expect(runBatchHunt(ctx, {}, d)).rejects.toBeInstanceOf(UserError);
  });
});

// ---------- adapting a similar package ----------

const DONOR_APP = "55555555-5555-4555-8555-555555555555";
const skillSet = ["SQL", "Roadmapping", "Payments", "Agile"];
const pkg = (over: Partial<DonorPackage> = {}): DonorPackage => ({ applicationId: DONOR_APP, company: "Beta Pay", title: "Senior Product Manager", skills: skillSet, approved: false, ...over });

describe("similar packages", () => {
  it("offers a package from 75% on, and says how alike it is", () => {
    const target = { title: "Product Manager II (Remote)", skills: skillSet };
    expect(findBestDonorPackage(target, [pkg()])).toEqual({ donorApplicationId: DONOR_APP, donorCompany: "Beta Pay", donorTitle: "Senior Product Manager", similarityPct: 100 });
    // Same role: two of four skills shared is 80%, one of four is 70%.
    expect(findBestDonorPackage(target, [pkg({ skills: skillSet.slice(0, 2) })])?.similarityPct).toBe(80);
    expect(similarityPct(target, pkg({ skills: skillSet.slice(0, 1) }))).toBe(70);
    expect(findBestDonorPackage(target, [pkg({ skills: skillSet.slice(0, 1) })])).toBeNull();
    expect(findBestDonorPackage(target, [])).toBeNull();
  });

  it("does not take a different role, or a title with no shared skills, for a similar job", () => {
    const pm = { title: "Product Manager", skills: skillSet };
    for (const title of ["Product Marketing Manager", "Project Manager", "Product Designer", "Engineering Manager"]) expect(findBestDonorPackage(pm, [pkg({ title })]), title).toBeNull();
    expect(findBestDonorPackage({ ...pm, skills: [] }, [pkg({ skills: [] })])).toBeNull();
  });

  it("picks the most similar, then the one already approved", () => {
    const target = { title: "Product Manager", skills: skillSet };
    const close = pkg({ applicationId: "close", skills: skillSet.slice(0, 3), approved: true });
    expect(findBestDonorPackage(target, [close, pkg({ applicationId: "same" })])?.donorApplicationId).toBe("same");
    expect(findBestDonorPackage(target, [pkg({ applicationId: "draft" }), pkg({ applicationId: "approved", approved: true })])?.donorApplicationId).toBe("approved");
  });
});

const src = (id: string) => profile.data.facts.filter((f) => f.id === id).map((f) => ({ id: f.id, text: f.text }));
const line = (fact: string, proposed: string, severity?: "block" | "warn") =>
  ({ original: src(fact)[0].text, proposed, fact_ids: [fact], reason: "Earlier reason", checks: severity ? [{ severity, message: "x" }] : [], sources: src(fact) });
const donorOf = (over: Partial<Donor> = {}): Donor => ({
  applicationId: DONOR_APP, job: { id: "66666666-6666-4666-8666-666666666666", title: "Product Manager", company: "Beta Pay", description: "- Experience with SQL\n- Own the roadmap end to end\n- Work with design teams" },
  wording: { status: "approved", content: { items: [line("F2", "Six years building payments products"), line("F1", "Rejected wording"), line("F1", "Cut merchant onboarding from 9 days to 4 days")], accepted: [0, 2] } },
  letter: { status: "draft", content: { text: "Dear Beta Pay, I cut onboarding time.", fact_ids: ["F1"], checks: [], sources: src("F1") } },
  ...over,
});
const adaptReply = (over: object = {}) => {
  const raw = JSON.stringify({
    suggestions: [{ original: "B2", proposed: "Cut onboarding time for merchants from 9 days to 4 days", fact_ids: ["F1"], reason: "Names the new focus" }],
    cover_letter: { text: "Acme Pay needs faster onboarding. I cut it from 9 days to 4.", fact_ids: ["F1"] }, ...over,
  });
  return { provider: "gemini" as const, model: "gemini-served", raw, parsed: parseImportedResult(raw), usage: null };
};
const adapt = (over: Parameters<typeof deps>[0] = {}, donor: Donor | null = donorOf()) =>
  deps({ loadDonor: vi.fn(async () => donor), complete: vi.fn(async () => adaptReply()), ...over });
const input = { targetJobId: JOB, donorApplicationId: DONOR_APP };
const saved = (d: HuntDeps) => JSON.parse(vi.mocked(d.importExternalResult!).mock.calls[0][2]);

describe("adapting a package", () => {
  it("carries over the accepted lines in order, with only the reworded one changed", async () => {
    const { d } = adapt();
    const r = await adaptApplicationPackage(ctx, input, d);
    expect(r).toMatchObject({ status: "prepared", jobId: JOB, adaptedFrom: { application_id: DONOR_APP, company: "Beta Pay", title: "Product Manager" } });
    expect(saved(d).suggestions).toEqual([
      { original: src("F2")[0].text, proposed: "Six years building payments products", fact_ids: ["F2"], reason: "Earlier reason" },
      { original: src("F1")[0].text, proposed: "Cut onboarding time for merchants from 9 days to 4 days", fact_ids: ["F1"], reason: "Names the new focus" },
    ]);
    expect(saved(d)).toMatchObject({ request_id: REQ, cover_letter: { text: expect.stringContaining("Acme Pay") } });
    expect(vi.mocked(d.importExternalResult!).mock.calls[0][4]).toEqual({ ownKey: true, adaptedFrom: { application_id: DONOR_APP, company: "Beta Pay", title: "Product Manager" } });
    expect(d.moveStage).toHaveBeenCalledWith(ctx, APP, "preparing");
  });

  it("rewords at most three lines and ignores suggestions for lines that are not there", async () => {
    const items = ["one", "two", "three", "four", "five"].map((w) => line("F1", `Line ${w}`));
    const change = (original: string) => ({ original, proposed: `New ${original}`, fact_ids: ["F1"] });
    const { d } = adapt({ complete: vi.fn(async () => adaptReply({ suggestions: ["B9", "B1", "B2", "B2", "Line three", "B4"].map(change) })) }, donorOf({ wording: { status: "draft", content: { items } } }));
    await adaptApplicationPackage(ctx, input, d);
    expect(saved(d).suggestions.map((x: { proposed: string }) => x.proposed)).toEqual(["New B1", "New B2", "New Line three", "Line four", "Line five"]);
  });

  it("sends only the facts in use and what is new in the posting", async () => {
    const { d } = adapt({}, donorOf({ wording: { status: "approved", content: { items: [line("F1", "Cut onboarding to 4 days")], accepted: [0] } } }));
    const target = { ...request, facts: [profile.data.facts[0]], job_snapshot: { ...request.job_snapshot, description: "- Experience with SQL\n- Own the roadmap end to end\n- Launch UPI payments in India" } };
    vi.mocked(d.createHandoffRequest!).mockResolvedValue({ request: target, text: "" });
    await adaptApplicationPackage(ctx, input, d);
    expect(d.createHandoffRequest).toHaveBeenCalledWith(ctx, JOB, ["F1"], false);
    const prompt = vi.mocked(d.complete!).mock.calls[0][0].userPrompt;
    expect(prompt).toContain("B1 (F1): Cut onboarding to 4 days");
    expect(prompt).toContain("Dear Beta Pay");
    expect(prompt).toContain("- Launch UPI payments in India");
    expect(prompt).not.toContain("Experience with SQL");
    expect(prompt).not.toContain("SCREENING QUESTIONS");
  });

  it("reuses saved answers and drafts only new questions, with every fact to answer them from", async () => {
    const { d } = adapt({
      listAnswers: vi.fn(async () => [answer("What is your notice period?", "verified", "30 days")]),
      complete: vi.fn(async () => adaptReply({ answers: [{ question: "Do you know SQL?", answer: "Yes.", fact_ids: ["F2"] }, { question: "What is your notice period?", answer: "None" }] })),
    });
    const r = await adaptApplicationPackage(ctx, { ...input, questions: ["What is your notice period?", "Do you know SQL?"] }, d);
    expect(r).toMatchObject({ answers: { reused: 1, drafted: 1, notSaved: 0 } });
    expect(d.addInferredAnswer).toHaveBeenCalledTimes(1);
    expect(vi.mocked(d.complete!).mock.calls[0][0].userPrompt).toContain("Q1: Do you know SQL?");
    expect(vi.mocked(d.createHandoffRequest!).mock.calls[0][2]).toEqual(["F1", "F2"]);
  });

  it("leaves out blocked lines and lines whose facts have changed, and refuses when none are left", async () => {
    const facts = profile.data.facts;
    const draft = { wording: { status: "draft" as const, content: { items: [line("F1", "Blocked", "block"), line("F1", "Warned", "warn")] } } };
    expect(reusableLines(draft, facts).map((l) => l.proposed)).toEqual(["Warned"]);
    expect(reusableLines(draft, [{ ...facts[0], text: "Cut onboarding time from 9 days to 6 days" }])).toEqual([]);
    // A line an older package repeated word for word was never tailored, so it carries nothing over.
    expect(reusableLines({ wording: { status: "draft", content: { items: [line("F1", facts[0].text)] } } }, facts)).toEqual([]);
    const { d } = adapt({}, donorOf({ wording: null }));
    await expect(adaptApplicationPackage(ctx, input, d)).rejects.toThrow(/Generate a fresh package/);
    expect(d.claimRun).not.toHaveBeenCalled();
  });

  it("sends far less than a full run for a typical profile and posting", async () => {
    const facts = Array.from({ length: 30 }, (_, i) => ({ id: `F${i + 1}`, kind: "achievement" as const, text: `Synthetic achievement number ${i + 1}: shipped a payments feature with design and engineering for merchants in India` }));
    const common = Array.from({ length: 12 }, (_, i) => `- Experience with shared requirement ${i}, working with teams across product, design and risk`).join("\n");
    const about = (c: string) => `${c} is a synthetic employer. `.repeat(60);
    const full = { ...request, facts, job_snapshot: { ...request.job_snapshot, description: `${about("Acme Pay")}\n${common}\n- Launch UPI payments in India\n- Report to the head of product` } };
    const items = facts.slice(0, 7).map((f) => ({ original: f.text, proposed: `${f.text}, reworded`, fact_ids: [f.id], reason: "", checks: [], sources: [{ id: f.id, text: f.text }] }));
    const { d } = adapt(
      { getApprovedProfile: vi.fn(async () => ({ ...profile, data: { ...profile.data, facts } })) as never, createHandoffRequest: vi.fn(async (_c: Ctx, _j: string, ids: string[]) => ({ request: { ...full, facts: facts.filter((f) => ids.includes(f.id)) }, text: "" })) as never },
      donorOf({ job: { ...donorOf().job, description: `${about("Beta Pay")}\n${common}` }, wording: { status: "draft", content: { items } }, letter: { status: "draft", content: { text: "word ".repeat(120), fact_ids: ["F1"], checks: [], sources: [{ id: "F1", text: facts[0].text }] } } }),
    );
    await adaptApplicationPackage(ctx, input, d);
    const ratio = vi.mocked(d.complete!).mock.calls[0][0].userPrompt.length / buildHuntPrompt(full, []).length;
    expect(ratio).toBeLessThan(0.5);
  });

  it("finds what is new by sentence when a posting lists no requirements", () => {
    expect(newInPosting("We move money. Own the roadmap.", "We move money. Launch in Pune.\n\nFull description: https://x.example/1")).toEqual(["Launch in Pune."]);
  });

  it("counts a quarter of a run, and hands back a quarter when the call fails or the note is missing", async () => {
    const ok = adapt({ runs: 3 });
    expect(await adaptApplicationPackage(ctx, input, ok.d)).toMatchObject({ runs: { used: 3.25, cap: 25 } });
    expect(ok.runs()).toBe(3.25);
    expect(ok.d.claimRun).toHaveBeenCalledWith(USER, ADAPT_RUN);

    for (const complete of [async () => { throw new ByokProviderError("timeout", null, "x"); }, async () => adaptReply({ cover_letter: null })]) {
      const bad = adapt({ runs: 3, complete: vi.fn(complete) as never });
      await expect(adaptApplicationPackage(ctx, input, bad.d)).rejects.toBeInstanceOf(HuntUpstreamError);
      expect(bad.d.releaseRun).toHaveBeenCalledWith(USER, "2026-12-01T00:00:00Z", 0.25);
      expect(bad.runs()).toBe(3);
      expect(bad.d.importExternalResult).not.toHaveBeenCalled();
    }
  });

  it("still adapts on the last quarter, when a full run no longer fits", async () => {
    const { d, runs } = adapt({ runs: 24.75 });
    const full = await prepareApplicationPackage(ctx, { jobId: JOB }, d).catch((e) => e);
    expect(full).toBeInstanceOf(QuotaExceededError);
    expect(full.message).toMatch(/0\.25 of an agent run left this month and this needs 1/);
    await adaptApplicationPackage(ctx, input, d);
    expect(runs()).toBe(25);
    await expect(adaptApplicationPackage(ctx, input, d)).rejects.toThrow(/all 25 agent runs/);
  });

  it("without a key makes the usual copy-and-paste request and uses no run", async () => {
    const { d } = adapt({ listAiConnections: vi.fn(async () => []) });
    expect(await adaptApplicationPackage(ctx, input, d)).toMatchObject({ status: "handoff", reason: "no_key", text: "PACKAGE TEXT" });
    expect(d.claimRun).not.toHaveBeenCalled();
  });

  it("refuses a donor that is not there, or is the job itself", async () => {
    expect(huntFailure(await adaptApplicationPackage(ctx, input, adapt({}, null).d).catch((e) => e)).status).toBe(404);
    const own = donorOf();
    await expect(adaptApplicationPackage(ctx, input, adapt({}, { ...own, job: { ...own.job, id: JOB } }).d)).rejects.toThrow(/different application/);
  });
});
