/** Skills with the AI: what is sent, how the reply is checked against the candidate's own lines, and what a call counts. Synthetic data only. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { profileDataSchema, preferencesSchema, type ProfileData } from "@/lib/profile";
import type { HostedClaim } from "@/lib/services/hunt";
import { buildSkillsPrompt, inLines, readSkillsReply, suggestSkills, type SkillDeps } from "@/lib/services/skill-suggest";
import type { Ctx } from "@/lib/services/types";

vi.mock("server-only", () => ({}));
const ctx = { supabase: {} as never, userId: "11111111-1111-4111-8111-111111111111" } as Ctx;
afterEach(() => vi.restoreAllMocks());

const profile: ProfileData = profileDataSchema.parse({
  full_name: "Ravi Menon", headline: "Chief Operating Officer", email: "ravi@example.test", phone: "+91 90000 11111", years_experience: 15, skills: ["SAP"],
  facts: [
    { id: "F1", kind: "experience", text: "Chief Operating Officer, Tidewater Freight, Mumbai, 2019 - Present" },
    { id: "F2", kind: "achievement", text: "Full P&L responsible for a 400-person logistics business" },
    { id: "F3", kind: "achievement", text: "Ran vendor management across 12 warehouses" },
  ],
});

describe("the request", () => {
  it("sends the headline and lines, the skills listed and the target, and no name, email or phone", () => {
    const p = buildSkillsPrompt(profile, ["SAP"], "COO, Logistics");
    for (const s of ["Chief Operating Officer", "Full P&L responsible", "SKILLS ALREADY LISTED: SAP", "MY TARGET: COO, Logistics"]) expect(p).toContain(s);
    for (const s of ["Ravi Menon", "example.test", "11111"]) expect(p).not.toContain(s);
  });
});

describe("the reply", () => {
  it("keeps found skills the lines say, turns the rest into suggestions, and drops repeats and what is listed", () => {
    const raw = "```json\n" + JSON.stringify({
      found: ["P&L", "vendor management", "Board reporting", "sap", "P&L", 7, ""],
      suggested: [{ skill: "Warehouse management", why: "You ran 12 warehouses." }, { skill: "vendor management", why: "again" }, { why: "no skill" }],
    }) + "\n```";
    expect(readSkillsReply(raw, profile, ["SAP"])).toEqual({
      found: ["P&L", "Vendor management"],
      suggested: [{ skill: "Board reporting", why: "Your lines suggest it, but do not name it." }, { skill: "Warehouse management", why: "You ran 12 warehouses." }],
    });
  });
  it("cannot be read when it is not JSON", () => {
    expect(readSkillsReply("Sorry, I can't help.", profile, [])).toBeNull();
  });
  it("matches whole words in order", () => {
    expect(inLines("Full P&L responsible", "P&L")).toBe(true);
    expect(inLines("Ran vendor management", "Management vendor")).toBe(false);
  });
});

describe("a call", () => {
  function deps(raw: string, over: object = {}) {
    return {
      enabled: () => false, hosted: () => true,
      getProfileState: vi.fn(async () => ({ draft: { id: "d", data: profile, preferences: preferencesSchema.parse({ desired_roles: "COO" }) }, approved: null })),
      claimHosted: vi.fn(async (): Promise<HostedClaim> => ({ ok: true, runs: 0.25, cap: 5, period_start: "2026-12-01T00:00:00Z" })),
      releaseHosted: vi.fn(async () => {}),
      completeHosted: vi.fn(async () => ({ raw, model: "m", provider: "gemini", parsed: { ok: false, error: "" } })),
      ...over,
    } as unknown as SkillDeps & Record<"claimHosted" | "releaseHosted" | "completeHosted", ReturnType<typeof vi.fn>>;
  }

  it("counts a quarter of a run as CV work and asks for a short reply without thinking", async () => {
    const d = deps(JSON.stringify({ found: ["P&L"], suggested: [] }));
    expect(await suggestSkills(ctx, ["SAP"], d)).toEqual({ found: ["P&L"], suggested: [] });
    expect(d.claimHosted).toHaveBeenCalledWith(ctx.userId, 0.25);
    expect(d.completeHosted).toHaveBeenCalledWith(expect.objectContaining({ maxTokens: 1500, noThinking: true, meter: { kind: "cv_improve", units: 0.25 } }));
  });
  it("hands the run back when the reply cannot be used", async () => {
    const d = deps("no json here");
    await expect(suggestSkills(ctx, [], d)).rejects.toThrow(/could not be used/);
    expect(d.releaseHosted).toHaveBeenCalled();
  });
  it("needs a profile with lines in it", async () => {
    const d = deps("{}", { getProfileState: vi.fn(async () => ({ draft: null, approved: null })) });
    await expect(suggestSkills(ctx, [], d)).rejects.toThrow(/Add your CV first/);
    expect(d.claimHosted).not.toHaveBeenCalled();
  });
});
