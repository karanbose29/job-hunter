/**
 * The Hunt Agent's preparation worker, with every database and provider call stood in for.
 * Synthetic data only.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { ByokProviderError } from "@/lib/ai/byok-router";
import { parseImportedResult, type HandoffRequest } from "@/lib/ai/handoff";
import type { AiConnection } from "@/lib/services/ai-connections";
import {
  HuntUpstreamError, QuotaExceededError, buildHuntPrompt, huntFailure, pickConnection, prepareApplicationPackage,
  quotaState, rankCandidates, resolveQuestions, runBatchHunt, type Candidate, type Claim, type HuntDeps,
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
  return { provider: "gemini" as const, model: "gemini-served", raw, parsed: parseImportedResult(raw) };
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
    claimRun: vi.fn(async (): Promise<Claim> => {
      claims.push("claim");
      if (runs >= 25) return { ok: false, runs, cap: 25, period_start: "2026-12-01T00:00:00Z" };
      runs++;
      return { ok: true, runs, cap: 25, period_start: "2026-12-01T00:00:00Z" };
    }),
    releaseRun: vi.fn(async () => { runs--; }),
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
    expect(bad.d.releaseRun).toHaveBeenCalledWith(USER, "2026-12-01T00:00:00Z");
    expect(bad.runs()).toBe(3);
    expect(bad.d.markKeyInvalid).not.toHaveBeenCalled();
  });

  it("marks a key the provider rejected as not valid", async () => {
    const { d } = deps({ complete: vi.fn(async () => { throw new ByokProviderError("auth", 401, "HTTP 401"); }) });
    await expect(prepareApplicationPackage(ctx, { jobId: JOB }, d)).rejects.toThrow(/rejected this key/);
    expect(d.markKeyInvalid).toHaveBeenCalledWith(USER, "gemini");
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
