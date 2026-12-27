/** Reading a CV again: when it runs, what it counts, and what happens to the draft. A stand-in for the AI; invented CVs only. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { HARD, ORDINARY } from "../../evals/cv-replay/hard-fixtures";
import { ByokProviderError } from "@/lib/ai/byok-router";
import { jobsIn } from "@/lib/cv/confidence";
import { draftProfileFromText, NO_RULES } from "@/lib/cv/parse";
import { READ_MAX_CHARS } from "@/lib/cv/read-again";
import { preferencesSchema } from "@/lib/profile";
import { readAgainOffer, readCvAgain, type ReadDeps } from "@/lib/services/cv-read-again";
import { ConsentNeededError, type HostedClaim } from "@/lib/services/hunt";
import type { ProfileVersion } from "@/lib/services/profile";
import type { Ctx } from "@/lib/services/types";

vi.mock("server-only", () => ({}));
const ctx = { supabase: {} as never, userId: "11111111-1111-4111-8111-111111111111" } as Ctx;
afterEach(() => vi.restoreAllMocks());

const TEXT = HARD.find((c) => c.id === "dates with dots")!.text;
/** Lines as sent: 1 Experience, 2 the job, 3 its dates, 4 its work, 5 the next job, 6 its dates, 7 Skills, 8 the skills. */
const REPLY = JSON.stringify({ headline: "", skills: ["SQL", "Excel"], jobs: [
  { head: [2, 3], title: "Program Manager", employer: "Lotus Pay", from: "04.2020", to: "Present", lines: [4] },
  { head: [5, 6], title: "Analyst", employer: "Kestrel Lending", from: "07.2016", to: "03.2020", lines: [] },
] });
const OK: HostedClaim = { ok: true, runs: 0.25, cap: 5, period_start: "2026-12-01T00:00:00Z", provider: "gemini", model: "gemini-3.5-flash-lite" };

function draftOf(text: string, over: Partial<ProfileVersion> = {}): ProfileVersion {
  const { data, warnings } = draftProfileFromText(text);
  return { id: "d1", version: 1, status: "draft", data, warnings, preferences: preferencesSchema.parse({}), source_cv_id: "cv1", created_at: "", approved_at: null, ...over };
}
function deps({ text = TEXT, draft = draftOf(text), raw = REPLY, claim = OK, ...over }: { text?: string; draft?: ProfileVersion | null; raw?: string; claim?: HostedClaim } & Partial<ReadDeps> = {}) {
  return {
    on: async () => true, hostedEngine: async () => ({ provider: "gemini" as const, model: "gemini-3.5-flash-lite" }),
    getProfileState: vi.fn(async () => ({ draft, approved: null })), cvText: async () => text, loadRules: async () => NO_RULES,
    claimHosted: vi.fn(async () => claim), releaseHosted: vi.fn(async () => {}), claimRun: vi.fn(), complete: vi.fn(),
    completeHosted: vi.fn(async () => ({ raw, model: "m", provider: "gemini", parsed: { ok: false, error: "" } })),
    writeDraft: vi.fn(async () => draft),
    ...over,
  } as unknown as ReadDeps & Record<"claimHosted" | "releaseHosted" | "claimRun" | "complete" | "completeHosted" | "writeDraft", ReturnType<typeof vi.fn>>;
}

describe("the offer", () => {
  it("is made for a CV with missed jobs, and says whether the candidate has changed the draft", async () => {
    expect(await readAgainOffer(ctx, draftOf(TEXT), deps())).toEqual({ edited: false });
    const changed = draftOf(TEXT);
    changed.data = { ...changed.data, skills: ["Jira"] };
    expect(await readAgainOffer(ctx, changed, deps())).toEqual({ edited: true });
  });
  it.each<[string, ProfileVersion, Partial<Parameters<typeof deps>[0]>]>([
    ["the flag is off", draftOf(TEXT), { on: async () => false }],
    ["the rules read it well", draftOf(ORDINARY[0].text), { text: ORDINARY[0].text }],
    ["the draft was typed by hand", draftOf(TEXT, { source_cv_id: null }), {}],
    ["the AI has read it already", draftOf(TEXT, { warnings: ["Job Hunter's AI read your work history from your CV. Check each job, date and line."] }), {}],
    ["the CV is very long", draftOf(TEXT), { text: TEXT + "\n" + "x ".repeat(READ_MAX_CHARS) }],
    ["the CV's text is gone", draftOf(TEXT), { cvText: async () => null }],
  ])("is not made when %s", async (_, draft, over) => expect(await readAgainOffer(ctx, draft, deps(over))).toBeNull());
});

describe("a read", () => {
  it("replaces the draft, costs the candidate nothing and is recorded as its own kind of call", async () => {
    const d = deps();
    expect(await readCvAgain(ctx, {}, d)).toBe("read");
    const [, data, , warnings, cvId] = d.writeDraft.mock.calls[0];
    expect(jobsIn(data)).toHaveLength(2);
    expect(data).toMatchObject({ full_name: "Asha Verma", email: "asha.verma@example.test" });
    expect(warnings[0]).toContain("Job Hunter's AI read your work history");
    expect(cvId).toBe("cv1");
    expect(d.claimHosted).toHaveBeenCalledWith(ctx.userId, 0.25);
    expect(d.releaseHosted).toHaveBeenCalledExactlyOnceWith(ctx.userId, OK.period_start, 0.25);
    expect(d.completeHosted).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ maxTokens: 4000, noThinking: true, meter: { kind: "cv_read", units: 0 } }));
  });
  it("sends no name or email, and never uses the candidate's own key", async () => {
    const d = deps();
    await readCvAgain(ctx, { accountName: "Asha V Verma" }, d);
    const { systemPrompt, userPrompt } = d.completeHosted.mock.calls[0][0];
    expect(systemPrompt + userPrompt).not.toMatch(/asha|example\.test/i);
    expect(userPrompt).toContain("07.2016 - 03.2020");
    expect(d.claimRun).not.toHaveBeenCalled();
    expect(d.complete).not.toHaveBeenCalled();
  });
  it("sends nothing without the agreement", async () => {
    const d = deps({ claim: { ...OK, ok: false, reason: "consent" } });
    await expect(readCvAgain(ctx, {}, d)).rejects.toBeInstanceOf(ConsentNeededError);
    expect(d.completeHosted).not.toHaveBeenCalled();
    expect(d.writeDraft).not.toHaveBeenCalled();
  });
  it.each<["paused" | "busy" | "month", RegExp]>([["paused", /cannot read CVs right now/], ["busy", /cannot read CVs right now/], ["month", /used your share/]])("stops when the claim says %s, and keeps the draft", async (reason, message) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const d = deps({ claim: { ...OK, ok: false, reason, runs: 5 } });
    await expect(readCvAgain(ctx, {}, d)).rejects.toThrow(message);
    expect(d.completeHosted).not.toHaveBeenCalled();
    expect(d.writeDraft).not.toHaveBeenCalled();
  });
  it("hands the run back once and keeps the draft when the AI fails or its reply cannot be used", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const failing = deps({ completeHosted: vi.fn(async () => { throw new ByokProviderError("upstream", 503, "down"); }) as never });
    const garbled = deps({ raw: "Sorry" });
    for (const d of [failing, garbled]) {
      await expect(readCvAgain(ctx, {}, d)).rejects.toThrow(/busy right now|could not be used/);
      expect(d.releaseHosted).toHaveBeenCalledTimes(1);
      expect(d.writeDraft).not.toHaveBeenCalled();
    }
  });
  it("leaves the draft alone when the AI finds no more jobs", async () => {
    const d = deps({ raw: JSON.stringify({ jobs: [] }) });
    expect(await readCvAgain(ctx, {}, d)).toBe("same");
    expect(d.writeDraft).not.toHaveBeenCalled();
    expect(d.releaseHosted).toHaveBeenCalledTimes(1);
  });
  it("asks before replacing changes, and pays for nothing until then", async () => {
    const draft = draftOf(TEXT);
    draft.data = { ...draft.data, skills: ["Jira"] };
    const d = deps({ draft });
    await expect(readCvAgain(ctx, {}, d)).rejects.toThrow(/You have changed this draft/);
    expect(d.claimHosted).not.toHaveBeenCalled();
    expect(await readCvAgain(ctx, { replaceEdits: true }, d)).toBe("read");
  });
  it("never overwrites a draft that changed while the AI was reading", async () => {
    const before = draftOf(TEXT);
    const saved = { ...before, preferences: preferencesSchema.parse({ locations: "Pune" }) };
    for (const later of [saved, { ...before, id: "d2" }, null]) {
      const getProfileState = vi.fn().mockResolvedValueOnce({ draft: before, approved: null }).mockResolvedValue({ draft: later, approved: null });
      const d = deps({ getProfileState });
      await expect(readCvAgain(ctx, {}, d)).rejects.toThrow(/Your draft changed/);
      expect(d.writeDraft).not.toHaveBeenCalled();
    }
  });
  it("refuses when it is not offered, whatever the browser asks", async () => {
    const d = deps({ on: async () => false });
    await expect(readCvAgain(ctx, { replaceEdits: true }, d)).rejects.toThrow(/cannot be read again/);
    expect(d.claimHosted).not.toHaveBeenCalled();
  });
});
