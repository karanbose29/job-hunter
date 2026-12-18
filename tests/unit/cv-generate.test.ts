/** Building a CV: which AI writes it, what the free build costs, and that nothing is added to what the candidate entered. Synthetic data only. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { unzipSync, strFromU8 } from "fflate";

import { ByokProviderError, runHostedCompletion } from "@/lib/ai/byok-router";
import { assembleCv } from "@/lib/cv/assemble";
import { buildCvPrompt, cvFromReply, parseCvReply, sourcesOf, withoutContact } from "@/lib/cv/generate";
import { cvDate, intakeSchema, type Intake } from "@/lib/cv/intake";
import { renderCvDocx } from "@/lib/docx";
import { groupExperience } from "@/lib/profile-display";
import type { AiConnection } from "@/lib/services/ai-connections";
import { buildCv, importCvReply, type CvDeps } from "@/lib/services/cv-generate";
import { ConsentNeededError } from "@/lib/services/hunt";
import type { Ctx } from "@/lib/services/types";

const USER = "11111111-1111-4111-8111-111111111111";
const guided = {
  mode: "guided", fullName: "Asha Example", targetRole: "Senior Product Manager, fintech",
  roles: [
    { title: "Analyst", company: "Beta Foods", location: "", start: "2017", end: "Dec 2020", notes: "made weekly sales reports" },
    { title: "Product Manager", company: "Acme Pay", location: "Pune", start: "01/2021", end: "present", notes: "- ran onboarding for merchants\n- worked with 4 engineers\nasha@example.test +91 98765 43210" },
  ],
  achievements: [{ text: "Cut onboarding time from 9 days to 4 days", role: 1 }],
  education: "MBA, IIM Kozhikode, 2015 - 2017", certifications: "", skills: "SQL, Figma",
};
const intake = intakeSchema.parse(guided);
const contact = { full_name: "Asha Example", email: "asha@example.test", phone: "", location: "" };
// Newest first: F1 is the Acme heading, F2-F4 its lines, F5 the Beta heading, F6 its line.
const goodReply = {
  summary: { text: "Product manager who cut merchant onboarding from 9 days to 4 days.", fact_ids: ["F1", "F2", "F4"] },
  roles: [
    { role: "R1", bullets: [{ text: "Ran merchant onboarding and cut its time from 9 days to 4 days", fact_ids: ["F2", "F4"] }, { text: "Worked with 4 engineers", fact_ids: ["F3"] }] },
    { role: "R2", bullets: [{ text: "Made weekly sales reports", fact_ids: ["F6"] }] },
  ],
  skills: ["sql", "Kubernetes"],
};
const make = (i: Intake, reply: object) => {
  const r = parseCvReply(JSON.stringify(reply));
  if (!r.ok) throw new Error(r.error);
  return cvFromReply(i, sourcesOf(i), r.value, contact);
};
const texts = (b: ReturnType<typeof make>) => b!.data.facts.map((f) => f.text);

/** A stand-in account: the database's rule for the free build, and a record of what was saved. */
function account(over: Partial<CvDeps> & { own?: boolean; agreed?: boolean } = {}) {
  const { own, agreed = true, ...rest } = over;
  const a = { free_cv_builds_used: 0, agreed, drafts: [] as object[] };
  const key: AiConnection = { provider: "openai", key_hint: "...abcd", default_model: "gpt-6-luna", is_valid: true, verified_at: "2026-12-10T00:00:00Z", updated_at: "2026-12-10T00:00:00Z" };
  const reply = async () => ({ provider: "gemini", model: "m", raw: "```json\n" + JSON.stringify(goodReply) + "\n```", parsed: { ok: false, error: "" } });
  const anon = {
    rpc: vi.fn(async (fn: string, args: { p_user_id: string }) => {
      expect(args.p_user_id).toBe(USER);
      if (fn === "release_free_cv_build") { a.free_cv_builds_used--; return { data: true, error: null }; }
      if (a.free_cv_builds_used >= 1) return { data: false, error: null };
      if (!a.agreed) return { data: null, error: { message: "consent needed" } };
      a.free_cv_builds_used++;
      return { data: true, error: null };
    }),
  };
  const deps = {
    anon: anon as never, cronSecret: "x".repeat(32), hosted: () => true, enabled: () => true,
    completeHosted: vi.fn(reply), complete: vi.fn(reply),
    listAiConnections: vi.fn(async () => (own ? [key] : [])),
    markKeyInvalid: vi.fn(async () => {}), setAgreed: vi.fn(async () => { a.agreed = true; }),
    ...rest,
  };
  // The real save path, on a stand-in for the profile tables.
  const query = { select: () => query, eq: () => query, order: () => query, limit: async () => ({ data: [], error: null }) };
  const supabase = { from: () => query, rpc: async (_: string, p: { p_data: object; p_preferences: object; p_warnings: string[] }) => {
    a.drafts.push(p);
    return { data: { id: "d", version: 1, status: "draft", data: p.p_data, preferences: p.p_preferences, warnings: p.p_warnings }, error: null };
  } };
  return { a, deps: deps as unknown as CvDeps & typeof deps, ctx: { supabase, userId: USER } as unknown as Ctx };
}
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe("the one free build", () => {
  it("runs on Job Hunter's key, is counted, and saves a draft profile", async () => {
    const { a, deps, ctx } = account();
    expect(await buildCv(ctx, { intake: guided }, deps)).toMatchObject({ status: "built", by: "hosted" });
    expect(a.free_cv_builds_used).toBe(1);
    expect(deps.complete).not.toHaveBeenCalled();
    expect(deps.completeHosted).toHaveBeenCalledWith(expect.objectContaining({ thinkingLevel: "MINIMAL", effort: "low" }));
    expect(a.drafts).toHaveLength(1);
    expect(a.drafts[0]).toMatchObject({ p_data: { full_name: "Asha Example", headline: "Product Manager" }, p_preferences: { desired_roles: "Senior product manager, fintech" }, p_source_cv_id: null });
  });
  it("then falls back to a request for the candidate's own AI app, without calling Job Hunter's key", async () => {
    const { a, deps, ctx } = account();
    await buildCv(ctx, { intake: guided }, deps);
    const second = await buildCv(ctx, { intake: guided }, deps);
    expect(second).toMatchObject({ status: "handoff", reason: "used" });
    expect(second.status === "handoff" && second.text).toContain("F1: Product Manager, Acme Pay, Pune, Jan 2021 - Present");
    expect(deps.completeHosted).toHaveBeenCalledTimes(1);
    expect(a.free_cv_builds_used).toBe(1);
    await importCvReply(ctx, { intake: guided, reply: JSON.stringify(goodReply) }, deps);
    expect(a.drafts).toHaveLength(2);
    expect((a.drafts[1] as { p_data: object }).p_data).toEqual((a.drafts[0] as { p_data: object }).p_data);
  });
  it("then uses the candidate's own connected key", async () => {
    const { a, deps, ctx } = account({ own: true });
    expect(await buildCv(ctx, { intake: guided }, deps)).toMatchObject({ by: "hosted" });
    expect(await buildCv(ctx, { intake: guided }, deps)).toMatchObject({ status: "built", by: "own", engine: "OpenAI GPT-6 Luna" });
    expect(deps.complete).toHaveBeenCalledWith(expect.objectContaining({ userId: USER, provider: "openai", model: "gpt-6-luna" }), expect.anything());
    expect(deps.completeHosted).toHaveBeenCalledTimes(1);
    expect(a).toMatchObject({ free_cv_builds_used: 1, drafts: { length: 2 } });
  });
  it("asks Gemini for the least thinking", async () => {
    vi.stubEnv("HOSTED_AI_ENABLED", "1");
    vi.stubEnv("HOSTED_GEMINI_API_KEY", "synthetic-key");
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ candidates: [{ content: { parts: [{ text: "{}" }] } }] }));
    await runHostedCompletion({ systemPrompt: "S", userPrompt: "U", thinkingLevel: "MINIMAL" }, { fetcher });
    expect(JSON.parse(fetcher.mock.calls[0][1]!.body as string).generationConfig.thinkingConfig).toEqual({ thinkingLevel: "MINIMAL" });
  });
  it("is handed back when no CV comes of it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const completeHosted of [
      vi.fn(async () => { throw new ByokProviderError("upstream", 503, "x"); }),
      vi.fn(async () => ({ raw: "Sorry, no." })),
      vi.fn(async () => ({ raw: '{"roles":[]}' })),
    ]) {
      const { a, deps, ctx } = account({ completeHosted: completeHosted as never });
      await expect(buildCv(ctx, { intake: guided }, deps)).rejects.toMatchObject({ hosted: true });
      expect(a).toMatchObject({ free_cv_builds_used: 0, drafts: [] });
    }
  });
  it("sends nothing before the candidate agrees, and is kept when they choose another way", async () => {
    const { a, deps, ctx } = account({ agreed: false, own: true });
    await expect(buildCv(ctx, { intake: guided }, deps)).rejects.toBeInstanceOf(ConsentNeededError);
    expect(deps.completeHosted).not.toHaveBeenCalled();
    expect(await buildCv(ctx, { intake: guided, route: "app" }, deps)).toMatchObject({ status: "handoff", reason: "chosen" });
    expect(await buildCv(ctx, { intake: guided, route: "own" }, deps)).toMatchObject({ by: "own" });
    expect(a.free_cv_builds_used).toBe(0);
    expect(await buildCv(ctx, { intake: guided, agree: true }, deps)).toMatchObject({ by: "hosted" });
  });
  it("is not offered where Job Hunter's AI is off", async () => {
    const { deps, ctx } = account({ hosted: () => false });
    expect(await buildCv(ctx, { intake: guided }, deps)).toMatchObject({ status: "handoff", reason: "off" });
    expect(deps.completeHosted).not.toHaveBeenCalled();
  });
  it("is not taken for a form that is not filled in", async () => {
    const { a, deps, ctx } = account();
    await expect(buildCv(ctx, { intake: { ...guided, roles: [{ ...guided.roles[0], start: "soon" }] } }, deps)).rejects.toThrow("Job 1: Choose a year for each date, with the month if you know it.");
    await expect(buildCv(ctx, { intake: { mode: "text", text: "short" } }, deps)).rejects.toThrow(/Paste more/);
    expect(a.free_cv_builds_used).toBe(0);
  });
});

describe("a CV from the five questions", () => {
  it("keeps supported wording under the right job, newest first, and typed education as it is", () => {
    const b = make(intake, goodReply);
    expect(texts(b)).toEqual([
      "Product manager who cut merchant onboarding from 9 days to 4 days.",
      "Product Manager, Acme Pay, Pune, Jan 2021 - Present",
      "Ran merchant onboarding and cut its time from 9 days to 4 days",
      "Worked with 4 engineers",
      "Analyst, Beta Foods, 2017 - Dec 2020",
      "Made weekly sales reports",
      "MBA, IIM Kozhikode, 2015 - 2017",
    ]);
    expect(b!.data.skills).toEqual(["SQL", "Figma"]); // Kubernetes was never entered, and "sales reports" does not make Sales a skill
    expect(groupExperience(b!.data.facts).map((g) => [g.role?.title, g.lines.length])).toEqual([["Product Manager", 2], ["Analyst", 1]]);
  });
  it("puts the candidate's own words back where the AI added or dropped something", () => {
    const b = make(intake, { roles: [{ role: "R1", bullets: [
      { text: "Led a team of 4 engineers", fact_ids: ["F3"] }, // said more than "worked with"
      { text: "Cut onboarding time by 56%", fact_ids: ["F4"] }, // a number nobody gave
      { text: "Made weekly sales reports", fact_ids: ["F6"] }, // belongs to another job
      { text: "Grew revenue", fact_ids: [] },
    ] }, { role: "R9", company: "Invented Corp", bullets: [{ text: "Ran onboarding", fact_ids: ["F2"] }] }] });
    expect(texts(b)).toEqual([
      "Product Manager, Acme Pay, Pune, Jan 2021 - Present",
      "worked with 4 engineers", "Cut onboarding time from 9 days to 4 days", "ran onboarding for merchants",
      "Analyst, Beta Foods, 2017 - Dec 2020", "made weekly sales reports", "MBA, IIM Kozhikode, 2015 - 2017",
    ]);
    expect(b!.warnings.join(" ")).toContain("4 lines are in your own words");
  });
  it("sends no name, email, phone, education or instruction to write the target job into the CV", () => {
    const p = buildCvPrompt(intake, sourcesOf(intake));
    for (const private_ of ["Asha", "asha@", "98765", "Kozhikode"]) expect(p).not.toContain(private_);
    expect(p).toContain("do not write it in the CV");
    expect(p).toContain("SKILLS ALREADY LISTED: SQL, Figma\n");
  });
});

describe("a CV from pasted text", () => {
  const pasted = intakeSchema.parse({
    mode: "text", fullName: "Asha Example",
    text: "Asha Example\nProduct Manager | Payments\nlinkedin.com/in/asha\nAbout\nI build payment products for small shops.\nExperience\nProduct Manager\nAcme Pay · Full-time\nJan 2021 - Present · 5 yrs 11 mos\nPune\nRan onboarding for merchants and wrote the specs in Figma for every release\nAnalyst\nBeta Foods\n2017 - Dec 2020\nEducation\nIIM Kozhikode\nMBA, Marketing\n2015 - 2017\nSkills\nSQL\nFigma",
  });
  const id = (t: string) => sourcesOf(pasted).lines.find((l) => l.text.startsWith(t))!.id;
  const job = { title: "Product Manager", company: "Acme Pay", location: "Pune", start: "January 2021", end: "Present", bullets: [{ text: "Ran onboarding for merchants", fact_ids: [id("Ran onboarding")] }] };
  it("keeps the jobs, dates and skills the text has", () => {
    const b = make(pasted, { headline: "Product Manager | Payments", summary: { text: "I build payment products for small shops.", fact_ids: [id("I build")] },
      roles: [{ title: "Analyst", company: "Beta Foods", start: "2017", end: "2020", bullets: [] }, job],
      education: [{ text: "MBA, Marketing, IIM Kozhikode, 2015 - 2017", fact_ids: [id("IIM"), id("MBA"), id("2015")] }], skills: ["merchants", "Python"] });
    expect(texts(b)).toEqual(["I build payment products for small shops.", "Product Manager, Acme Pay, Pune, Jan 2021 - Present", "Ran onboarding for merchants",
      "Analyst, Beta Foods, 2017 - 2020", "MBA, Marketing, IIM Kozhikode, 2015 - 2017"]);
    expect(b!.data).toMatchObject({ headline: "Product Manager | Payments", skills: ["SQL", "Figma", "merchants"] }); // the first two found without the AI; Python is nowhere in the text
  });
  it("leaves out an employer, date or headline the text does not have, and says so", () => {
    const b = make(pasted, { headline: "Chief Product Officer", roles: [{ ...job, start: "Jan 2019" }, { title: "Product Manager", company: "Globex", start: "2017", end: "2020", bullets: [] }] });
    expect(texts(b)).toEqual(["Product Manager, Acme Pay, Pune", "Ran onboarding for merchants"]);
    expect(b!.data.headline).toBe("Product Manager");
    expect(b!.warnings).toContainEqual(expect.stringContaining('left out "Product Manager, Globex"'));
    expect(b!.warnings).toContainEqual(expect.stringContaining("Add the dates for Product Manager, Acme Pay"));
    expect(make(pasted, { roles: [{ title: "CEO", company: "Globex", bullets: [] }] })).toBeNull();
  });
  it("takes out contact details but not dates or amounts", () => {
    expect(withoutContact("ASHA  example, a.b@c.in, +91 98765-43210, https://x.y/z, 2019 - 2021, 120000 users", "Asha Example").replace(/\s+/g, " ")).toBe(" , , , 2019 - 2021, 120000 users");
  });
});

it("reads dates the ways people write them", () => {
  expect(["january 2021", "Sept. 2020", "3/2019", "2019-03", "2021", "now", "13/2020", "soon"].map(cvDate)).toEqual(["Jan 2021", "Sep 2020", "Mar 2019", "Mar 2019", "2021", "Present", null, null]);
});

it("becomes a one-column Word file with standard headings and no tables", async () => {
  const cv = assembleCv(make(intake, goodReply)!.data);
  const files = unzipSync(new Uint8Array(await renderCvDocx(cv, { title: "CV", description: "Test" })));
  const xml = strFromU8(files["word/document.xml"]);
  for (const t of ["SUMMARY", "EXPERIENCE", "EDUCATION", "SKILLS", "Acme Pay, Pune", "Jan 2021 to now"]) expect(xml).toContain(t);
  expect(xml).not.toMatch(/<w:tbl>|<w:cols [^>]*w:num="[2-9]/);
});
