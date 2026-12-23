/** Preparing on Job Hunter's own key: which engine is used, what it counts, how it fails, and what the page shows. Synthetic data only. */
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/app/hunt/actions", () => ({ trackFoundAction: vi.fn() }));

import { FailureNotice } from "@/components/hunt/FailureNotice";
import { HuntBar } from "@/components/hunt/HuntBar";
import { buildRequest, ByokProviderError, runByokCompletion, runHostedCompletion } from "@/lib/ai/byok-router";
import { hostedEnabled } from "@/lib/ai/hosted";
import { parseImportedResult } from "@/lib/ai/handoff";
import { aiSource } from "@/lib/ai/provenance";
import type { AiConnection } from "@/lib/services/ai-connections";
import { ConsentNeededError, QuotaExceededError, getHostedQuota, huntFailure, pickEngine, prepareApplicationPackage, runBatchHunt, type HostedClaim, type HuntDeps } from "@/lib/services/hunt";
import type { Ctx } from "@/lib/services/types";

const SAMPLE = readFileSync("fixtures/sample-ai-reply.json", "utf8");
const KEY = "synthetic-hosted-key-1234567890";
const JOB = "22222222-2222-4222-8222-222222222222";
const ctx = { supabase: {} as never, userId: "11111111-1111-4111-8111-111111111111" } as Ctx;
const own: AiConnection = { provider: "openai", key_hint: "...abcd", default_model: "gpt-6-luna", is_valid: true, verified_at: "2026-12-10T00:00:00Z", updated_at: "2026-12-10T00:00:00Z" };
const PERIOD = "2026-12-01T00:00:00Z";
const on = () => { vi.stubEnv("HOSTED_AI_ENABLED", "1"); vi.stubEnv("HOSTED_GEMINI_API_KEY", KEY); };
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); vi.restoreAllMocks(); });

function deps(over: Partial<HuntDeps> = {}) {
  const facts = [{ id: "F1", kind: "achievement", text: "Cut onboarding time from 9 days to 4 days" }];
  const d = {
    enabled: () => true,
    hosted: () => true,
    getApprovedProfile: vi.fn(async () => ({ id: "pv", data: { facts } })),
    getJobWithApplication: vi.fn(async () => ({ job: { id: JOB }, application: { id: "a", stage: "saved" } })),
    listAiConnections: vi.fn(async () => [] as AiConnection[]),
    listAnswers: vi.fn(async () => []),
    createHandoffRequest: vi.fn(async () => ({ request: { id: "r", job_snapshot: { title: "PM", company: "Acme", location: null, description: "x" }, profile_header: { skills: [] }, facts }, text: "T" })),
    complete: vi.fn(async () => ({ model: "own", parsed: parseImportedResult(SAMPLE) })),
    completeHosted: vi.fn(async () => ({ model: "served", parsed: parseImportedResult(SAMPLE) })),
    claimRun: vi.fn(async () => ({ ok: true, runs: 1, cap: 25, period_start: PERIOD })),
    claimHosted: vi.fn(async (): Promise<HostedClaim> => ({ ok: true, runs: 1, cap: 5, period_start: PERIOD })),
    releaseRun: vi.fn(async () => {}),
    releaseHosted: vi.fn(async () => {}),
    markKeyInvalid: vi.fn(async () => {}),
    importExternalResult: vi.fn(async () => "imported"),
    moveStage: vi.fn(async () => ({})),
    saveFound: vi.fn(async () => ({ job: { id: JOB } })),
    ...over,
  };
  return d as unknown as HuntDeps & typeof d;
}
const prepare = (d: HuntDeps) => prepareApplicationPackage(ctx, { jobId: JOB }, d);
const refused = (reason: HostedClaim["reason"], runs = 0) => ({ claimHosted: vi.fn(async (): Promise<HostedClaim> => ({ ok: false, reason, runs, cap: 5, period_start: PERIOD })) });

describe("which AI drafts", () => {
  it("is off unless both the flag and the key are set", async () => {
    expect(await hostedEnabled()).toBe(false);
    vi.stubEnv("HOSTED_AI_ENABLED", "1");
    expect(await hostedEnabled()).toBe(false);
    on();
    expect(await hostedEnabled()).toBe(true);
  });
  it("prefers the candidate's own usable key, then Job Hunter's, then neither", () => {
    expect(pickEngine([own], true)).toMatchObject({ kind: "own", provider: "openai" });
    expect(pickEngine([{ ...own, is_valid: false }], true)).toMatchObject({ kind: "hosted", provider: "gemini" });
    expect(pickEngine([], false)).toBeNull();
    expect(pickEngine([], true, "openai")).toBeNull(); // asked for a key that is not there
  });
});

describe("a run on Job Hunter's key", () => {
  it("counts on its own allowance and labels the drafts", async () => {
    const d = deps();
    expect(await prepare(d)).toMatchObject({ status: "prepared", provider: "gemini", runs: { used: 1, cap: 5 } });
    expect(d.claimHosted).toHaveBeenCalledWith(ctx.userId, 1);
    expect(d.claimRun).not.toHaveBeenCalled();
    expect(d.complete).not.toHaveBeenCalled();
    expect((d.importExternalResult as ReturnType<typeof vi.fn>).mock.calls[0].slice(3)).toEqual(["gemini", { hosted: true }]);
    expect(aiSource("gemini (job hunter)", "your")).toBe("Job Hunter's AI (Gemini)");
  });
  it("leaves the allowance alone when the candidate has their own key", async () => {
    const d = deps({ listAiConnections: vi.fn(async () => [own]) });
    await prepare(d);
    expect(d.claimHosted).not.toHaveBeenCalled();
    expect(d.completeHosted).not.toHaveBeenCalled();
  });
  it("sends nothing before the candidate agrees, while paused from /admin, at the limit, or when everyone's limit is reached", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const [over, status, says] of [
      [refused("consent"), 428, /agree/],
      [refused("month", 5), 429, /all 5 agent runs/],
      [refused("month", 2), 429, /all 5 agent runs/], // out of calls, not of runs
      [refused("busy"), 422, /for today/],
      [refused("paused"), 422, /paused for now/],
    ] as const) {
      const d = deps(over);
      const e = await prepare(d).catch((x) => x);
      expect(huntFailure(e).status).toBe(status);
      expect(huntFailure(e).message).toMatch(says);
      expect(d.completeHosted).not.toHaveBeenCalled();
      expect(d.createHandoffRequest).not.toHaveBeenCalled();
      expect(d.releaseHosted).not.toHaveBeenCalled();
    }
  });
  it("hands the run back when Google fails, without blaming a key the candidate does not have", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const kind of ["auth", "quota", "upstream"] as const) {
      const d = deps({ completeHosted: vi.fn(async () => { throw new ByokProviderError(kind, 500, "x"); }) });
      const f = huntFailure(await prepare(d).catch((x) => x));
      expect(f).toMatchObject({ status: 422, extra: { hosted: true } });
      expect(f.message).toBe("Job Hunter's AI is busy right now. Try again in a few minutes.");
      expect(d.releaseHosted).toHaveBeenCalledWith(ctx.userId, PERIOD, 1);
      expect(d.releaseRun).not.toHaveBeenCalled();
      expect(d.markKeyInvalid).not.toHaveBeenCalled();
    }
  });
  it("a batch asks for agreement first and takes no more jobs than the allowance", async () => {
    const found = [1, 2, 3].map((n) => ({ id: `f${n}`, title: "PM", company: "Acme", match_level: "meets" as const, match: null, first_seen_at: `2026-12-0${n}` }));
    const state = { runs: 3, cap: 5, remaining: 2, monthly: 2, extra: 0, insiderWaiting: 0, insider: false, insiderGiven: false, periodStart: PERIOD, resetsAt: PERIOD };
    const no = deps({ listCandidates: vi.fn(async () => found), getHostedQuota: vi.fn(async () => ({ ...state, agreed: false })) });
    await expect(runBatchHunt(ctx, {}, no)).rejects.toBeInstanceOf(ConsentNeededError);
    expect(no.saveFound).not.toHaveBeenCalled();
    const yes = deps({ listCandidates: vi.fn(async () => found), getHostedQuota: vi.fn(async () => ({ ...state, agreed: true })) });
    expect(await runBatchHunt(ctx, {}, yes)).toMatchObject({ succeeded: 2, skippedQuota: 1 });
    expect(yes.saveFound).toHaveBeenCalledTimes(2);
  });
  it("reads as used up once the month's calls are, and starts again next month", async () => {
    const row = { hosted_ai_used: 1, hosted_ai_calls: 20, hosted_ai_period_start: "2026-12-01T00:00:00Z", hosted_ai_agreed_at: null };
    // Not an Insider: their table has no row for this candidate.
    const c = { ...ctx, supabase: { from: (t: string) => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: t === "insiders" ? null : row, error: null }) }) }) }) } as never };
    expect(await getHostedQuota(c, new Date("2026-12-14T00:00:00Z"))).toMatchObject({ remaining: 0, cap: 5, agreed: false });
    expect(await getHostedQuota(c, new Date("2027-01-02T00:00:00Z"))).toMatchObject({ remaining: 5 });
  });
  it("is a kind of quota error the page already knows", () => expect(new QuotaExceededError(5, 5, PERIOD)).toBeInstanceOf(Error));
});

describe("calling the provider", () => {
  const ok = () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: SAMPLE }] } }] }), { status: 200 });
  const bad = (status: number) => new Response(JSON.stringify({ error: { code: status, message: `private words ${KEY}`, status: "UNAVAILABLE" } }), { status });
  const run = async (replies: Response[]) => {
    vi.useFakeTimers();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetcher = vi.fn<typeof fetch>(async () => replies.shift()!);
    const p = runHostedCompletion({ systemPrompt: "S", userPrompt: "U" }, { fetcher }).catch((e) => e);
    await vi.runAllTimersAsync();
    return { result: await p, fetcher, log };
  };
  it("tries an overloaded provider again, up to three times, and logs only its short code", async () => {
    on();
    const once = await run([bad(503), ok()]);
    expect(once.result.parsed.ok).toBe(true);
    expect(once.fetcher).toHaveBeenCalledTimes(2);
    expect(once.fetcher.mock.calls[0][0]).not.toContain(KEY);
    expect(once.log.mock.calls).toEqual([["[ai provider error]", "gemini", 503, "UNAVAILABLE"]]);
    const never = await run([bad(503), bad(500), bad(503), ok()]);
    expect(never.result).toMatchObject({ kind: "upstream", status: 503 });
    expect(never.fetcher).toHaveBeenCalledTimes(3);
  });
  it("asks the model to think first, and leaves a candidate's own key as it was", async () => {
    on();
    const { fetcher } = await run([ok()]);
    expect(JSON.parse(fetcher.mock.calls[0][1]!.body as string).generationConfig).toMatchObject({ thinkingConfig: { thinkingLevel: "MEDIUM" }, maxOutputTokens: 12000 });
    expect(buildRequest("gemini", "gemini-3.5-flash-lite", KEY, { systemPrompt: "S", userPrompt: "U", maxTokens: 8000, json: true }).init.body).not.toContain("thinking");
  });
  it("does not repeat a request the provider refused", async () => {
    on();
    for (const status of [400, 401, 429]) expect((await run([bad(status), ok()])).fetcher).toHaveBeenCalledTimes(1);
  });
  it("calls nobody when it is off", async () => {
    const { result, fetcher } = await run([ok()]);
    expect(result.message).toMatch(/not set up/);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("retries on the candidate's own key too", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const replies = [bad(503), ok()];
    const fetcher = vi.fn<typeof fetch>(async () => replies.shift()!);
    const p = runByokCompletion({ userId: ctx.userId, provider: "gemini", systemPrompt: "S", userPrompt: "U" }, { anon: { rpc: async () => ({ data: KEY, error: null }) } as never, cronSecret: "x".repeat(32), fetcher });
    await vi.runAllTimersAsync();
    expect((await p).parsed.ok).toBe(true);
  });
});

describe("the Hunt page", () => {
  const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
  const bar = (p: object = {}) => renderToStaticMarkup(<HuntBar engine={null} hosted={{ ask: false }} keyRejected={false} quota={{ cap: 5, remaining: 4, resets: "1 January" }} matches={9} {...p} />);
  it("needs no key, and says what is left", () => {
    expect(text(bar())).toContain("Included Job Hunter's AI drafts your CV wording and cover note");
    expect(text(bar())).toMatch(/4 of 5 free runs left/);
    expect(text(bar())).toContain("Run Hunt on top 4 by fit");
    expect(bar()).not.toContain("ai-engine");
    expect(text(bar({ quota: { cap: 5, remaining: 0.75, resets: "1 January" } }))).toMatch(/reset on 1 January\. Until then you can prepare jobs below with your own AI app/);
    expect(text(bar({ keyRejected: true }))).toContain("own AI key was rejected");
  });
  it("a failure of Job Hunter's AI does not send the candidate to fix a key", () => {
    const html = renderToStaticMarkup(<FailureNotice failure={{ status: 422, message: "Busy.", hosted: true }} />);
    expect(html).not.toContain("ai-engine");
    expect(text(html)).toContain("was not counted");
  });
});
