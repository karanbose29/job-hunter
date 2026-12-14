/** Improve CV: merging the candidate's answers, keywords, and never adding what they did not say. Synthetic data only. */
import JSZip from "jszip";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildRequest, ByokProviderError, runHostedCompletion } from "@/lib/ai/byok-router";
import { assembleCv } from "@/lib/cv/assemble";
import { renderCvDocx } from "@/lib/docx";
import { groupExperience } from "@/lib/profile-display";
import { profileDataSchema, type ProfileData } from "@/lib/profile";
import {
  applyImprovement, buildImprovePrompt, currentRole, ground, improveSchema, mergeImprovement, missingKeywords, parseReply, previewImprovement, readMonth,
  type ImproveDeps, type ImproveInput, type ImproveReply,
} from "@/lib/services/cv-improve";
import { ConsentNeededError, type HostedClaim } from "@/lib/services/hunt";
import type { Ctx } from "@/lib/services/types";

const NOW = new Date("2026-12-14T00:00:00Z");
const BASE = "33333333-3333-4333-8333-333333333333";
const PERIOD = "2026-12-01T00:00:00Z";
const ctx = { supabase: {} as never, userId: "11111111-1111-4111-8111-111111111111" } as Ctx;
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const profile: ProfileData = profileDataSchema.parse({
  full_name: "Asha Rao", headline: "Product Manager", email: "asha@example.test", phone: "+91 90000 00000", years_experience: 7, skills: ["SQL", "Roadmap"],
  facts: [
    { id: "F1", kind: "summary", text: "Product manager in payments." },
    { id: "F2", kind: "experience", text: "Product Manager, Lumen Payments, Bengaluru, Jan 2021 - Present" },
    { id: "F3", kind: "achievement", text: "Was responsible for managing merchant onboarding, cutting time from 9 days to 4 days" },
    { id: "F4", kind: "achievement", text: "Worked on weekly reports for the category team" },
    { id: "F5", kind: "experience", text: "Analyst, Orchid Retail, Pune, Jun 2017 - Dec 2020" },
    { id: "F6", kind: "achievement", text: "Built dashboards for 12 stores" },
    { id: "F7", kind: "education", text: "BCom, Pune University, 2017" },
  ],
});
const answers = (over: Partial<ImproveInput> = {}) => improveSchema.parse(over);
const newJob = (over: object = {}) => answers({ recentRole: { company: "Kite Labs", title: "Senior Product Manager", startDate: "Jan 2024", isCurrent: true, endDate: "", highlights: "- Launched a UPI checkout used by 40 merchants\n- Was responsible for the pricing page", ...over }, previousRoleEnd: "Dec 2023" });
const reply = (over: Partial<ImproveReply>): ImproveReply => ({ updated_bullets: [], new_bullets: [], ...over });
const merge = (input: ImproveInput, r?: ImproveReply, accept?: string[], data = profile) => mergeImprovement(data, input, r, accept, NOW);
const cv = (d: ProfileData) => groupExperience(d.facts).map((g) => [g.role && `${g.role.title} @ ${g.role.where} (${g.role.dates})`, ...g.lines.map((l) => l.text)]);

describe("tense and added purposes", () => {
  const now = { ...profile, facts: profile.facts.map((f) => (f.id === "F4" ? { ...f, text: "Lead weekly reports for the category team" } : f)) };
  const past = reply({ updated_bullets: [{ fact_id: "F4", text: "Led weekly category team reports", uses: [] }] });
  it("does not tick wording that makes current work read as finished", () => {
    const out = merge(answers({ newSkills: ["Jira"] }), past, undefined, now);
    expect(out.updatedBullets[0].warnings.join()).toContain("work you do now");
    expect(out.accepted).toEqual([]);
    expect(buildImprovePrompt(now, answers())).toMatch(/CURRENT WORK.*: F4\./);
  });
  it("accepts the past tense for a job they have just left", () => {
    const out = merge(newJob(), past, undefined, now);
    expect(out.updatedBullets[0].warnings).toEqual([]);
    const prompt = buildImprovePrompt(now, newJob());
    expect(prompt).toContain("I HAVE NOW LEFT this job, so write its lines in the past tense: F3, F4.");
    expect(prompt).not.toContain("CURRENT WORK");
    expect(prompt).not.toContain("cover_letter");
  });
  it("asks about a purpose the candidate did not give", () => {
    expect(ground("Built dashboards for 12 stores to improve visibility", "Built dashboards for 12 stores", [])!.join()).toContain("Purpose or result you did not give: \"to improve visibility\"");
  });
});

describe("merging a job", () => {
  it("puts a new job in date order and ends the one before it", () => {
    const out = merge(newJob());
    expect(cv(out.updatedGraph)).toEqual([
      ["Senior Product Manager @ Kite Labs (Jan 2024 to now)", "Launched a UPI checkout used by 40 merchants", "Was responsible for the pricing page"],
      ["Product Manager @ Lumen Payments, Bengaluru (Jan 2021 to Dec 2023)", profile.facts[2].text, profile.facts[3].text],
      ["Analyst @ Orchid Retail, Pune (Jun 2017 to Dec 2020)", "Built dashboards for 12 stores"],
    ]);
    expect(out.addedRoles).toEqual([expect.objectContaining({ title: "Senior Product Manager", company: "Kite Labs", dates: "Jan 2024 to now", existing: false })]);
    // Lines that stay keep their ids, so documents that cite them still match.
    for (const f of profile.facts.filter((x) => x.id !== "F2")) expect(out.updatedGraph.facts).toContainEqual(f);
    expect(new Set(out.updatedGraph.facts.map((f) => f.id)).size).toBe(out.updatedGraph.facts.length);
  });
  it("puts an older job between the others, and follows a CV written oldest first", () => {
    const older = newJob({ startDate: "Jun 2019", endDate: "Dec 2019", isCurrent: false, highlights: "" });
    expect(cv(merge({ ...older, previousRoleEnd: "" }).updatedGraph).map((g) => g[0])).toEqual([expect.stringContaining("Lumen"), expect.stringContaining("Kite"), expect.stringContaining("Orchid")]);
    const [s, a, b, c, d, e, ed] = profile.facts;
    const asc = { ...profile, facts: [s, d, e, a, b, c, ed] };
    expect(cv(merge(newJob(), undefined, undefined, asc).updatedGraph).map((g) => g[0])).toEqual([expect.stringContaining("Orchid"), expect.stringContaining("Lumen"), expect.stringContaining("Kite")]);
  });
  it("keeps an older job above the projects", () => {
    const data = { ...profile, facts: [...profile.facts.slice(0, 6), { id: "F8", kind: "experience" as const, text: "Key projects" }, { id: "F9", kind: "achievement" as const, text: "Built a fee calculator" }, profile.facts[6]] };
    const out = merge(answers({ recentRole: { title: "Intern", company: "Kite Labs", startDate: "Jan 2016", endDate: "May 2016", isCurrent: false, highlights: "Wrote test cases" } }), undefined, undefined, data);
    expect(cv(out.updatedGraph).map((g) => g[0])).toEqual([expect.stringContaining("Lumen"), expect.stringContaining("Orchid"), expect.stringContaining("Kite"), expect.stringContaining("Key projects")]);
    expect(cv(out.updatedGraph).at(-1)!.at(-1)).toBe("Built a fee calculator");
  });
  it("adds results to a job already on the CV instead of listing it twice", () => {
    expect(currentRole(profile)).toEqual({ title: "Product Manager", company: "Lumen Payments, Bengaluru" });
    const out = merge(answers({ recentRole: { title: "product manager", company: "Lumen Payments", startDate: "", isCurrent: true, endDate: "", highlights: "Signed 15 banks" } }));
    expect(cv(out.updatedGraph)[0].at(-1)).toBe("Signed 15 banks");
    expect(cv(out.updatedGraph)).toHaveLength(2);
    expect(out.addedRoles[0].existing).toBe(true);
  });
  it("never moves an existing line to another job, however the headings are written", () => {
    const pipes = profileDataSchema.parse({ full_name: "A", facts: ["Built the first team", "Product Manager", "Lumen | Bengaluru", "Jan 2021 - Present", "Ran reports", "Analyst", "Orchid | Pune", "Jun 2017 - Dec 2020", "Built dashboards"].map((text, i) => ({ id: `F${i + 1}`, kind: i ? "achievement" : "experience", text })) });
    const was = groupExperience(pipes.facts);
    const out = merge(newJob({ highlights: "Launched UPI checkout" }), undefined, undefined, pipes).updatedGraph;
    const now = groupExperience(out.facts);
    for (const g of was) expect(now.find((x) => x.lines.some((l) => l.id === g.lines[0].id))!.lines.filter((l) => g.lines.some((y) => y.id === l.id))).toHaveLength(g.lines.length);
    expect(now).toHaveLength(was.length + 1);
  });
  it("says when the CV would show two current jobs, and asks for dates it can read", () => {
    expect(merge({ ...newJob(), previousRoleEnd: "" }).reminders.join()).toMatch(/two current jobs.*7 years/);
    for (const [over, says] of [[{ startDate: "soon" }, /started/], [{ startDate: "Jan 2030" }, /future/], [{ isCurrent: false }, /left/], [{ isCurrent: false, endDate: "Jan 2023" }, /before the start/]] as const) expect(() => merge(newJob(over))).toThrow(says);
    expect(() => merge({ ...newJob(), previousRoleEnd: "Jan 2020" })).toThrow(/previous job ended/);
    expect(["Jan 2024", "january 2024", "01/2024", "2024-01"].map((t) => readMonth(t)?.text)).toEqual(Array(4).fill("Jan 2024"));
    expect([readMonth("2024")?.text, readMonth("13/2024"), readMonth("later")]).toEqual(["2024", null, null]);
  });
  it("adds certifications as written, and says which notes were not placed", () => {
    const out = merge(answers({ extraNotes: "Certified Scrum Product Owner, 2025\nStudying for a PMP certification\nHelped with hiring" }));
    expect(out.addedCertifications).toEqual(["Certified Scrum Product Owner, 2025"]);
    expect(out.unplaced).toEqual(["Studying for a PMP certification", "Helped with hiring"]);
  });
});

describe("keywords", () => {
  it("are the ones most matched postings ask for and the CV does not mention, at most ten", () => {
    const found = missingKeywords(profile, ["Product Manager\nAgile, SQL, Jira and dashboards", "Agile and A/B testing", "We react to growth"], "Product manager");
    expect(found.slice(0, 2)).toEqual([{ skill: "Agile", jobs: 2 }, expect.objectContaining({ jobs: 1 })]);
    expect(found).toHaveLength(10);
    const names = found.map((k) => k.skill);
    for (const s of ["SQL", "Roadmap", "Dashboards", "React", "Growth"]) expect(names).not.toContain(s);
  });
  it("go into the CV only when ticked, once, and into the Word file", async () => {
    const out = merge(answers({ newSkills: ["agile", "sql", "A/B testing"] }));
    expect(out.addedSkills).toEqual(["Agile", "A/B testing"]);
    expect(out.updatedGraph.skills).toEqual(["SQL", "Roadmap", "Agile", "A/B testing"]);
    const zip = await JSZip.loadAsync(await renderCvDocx(assembleCv(merge({ ...newJob(), newSkills: ["Agile"] }).updatedGraph), { title: "CV", description: "" }));
    const text = (await zip.file("word/document.xml")!.async("string")).replace(/<[^>]+>/g, " ");
    for (const s of ["Kite Labs", "Jan 2024 to now", "Launched a UPI checkout", "Agile"]) expect(text).toContain(s);
  });
});

describe("grounding", () => {
  const line = profile.facts[2].text;
  it("accepts a stronger line that says the same", () => {
    expect(ground("Managed merchant onboarding, cutting time from 9 days to 4 days", line, profile.skills)).toEqual([]);
  });
  it.each([
    ["an employer", "Managed merchant onboarding for Infosys, cutting time from 9 days to 4 days"],
    ["an employer as the first word", "Infosys merchant onboarding cut from 9 days to 4 days"],
    ["a number", "Managed onboarding for 30 merchants, cutting time from 9 days to 4 days"],
    ["part of a number", "Cut merchant onboarding from 9 days to 4 days, 40% faster"],
    ["a number in words", "Managed onboarding with ten colleagues, cutting time from 9 days to 4 days"],
    ["a skill they do not list", "Managed merchant onboarding in Salesforce, cutting time from 9 days to 4 days"],
    ["a skill in small letters", "Managed merchant onboarding with kubernetes, from 9 days to 4 days"],
    ["a qualification", "Managed merchant onboarding as a certified PMP, from 9 days to 4 days"],
    ["a job heading", "Director, Infosys, Pune, Jan 2021 - Present"],
  ])("leaves out a line that adds %s", (_, text) => expect(ground(text, line, profile.skills)).toBeNull());
  it("asks the candidate to check a bigger claim, a lost number, and a skill of theirs used somewhere new", () => {
    const warn = (t: string, from = line) => ground(t, from, profile.skills)?.join(" ");
    expect(warn("Led lead generation for the category team", "Worked on lead generation for the category team")).toMatch(/led/);
    expect(warn("Managed merchant onboarding, cutting time")).toMatch(/Leaves out a number you gave: 9, 4/);
    expect(warn("Prepared weekly SQL reports for the category team", "Prepared weekly reports for the category team")).toMatch(/Mentions SQL/);
  });

  it("never lets an invented employer, title or date into the CV, even when the browser asks for it", () => {
    const bad = reply({
      updated_bullets: [
        { fact_id: "F2", text: "Director, Infosys, Bengaluru, Jan 2015 - Present", uses: [] }, // a heading
        { fact_id: "F3", text: "Managed onboarding at Infosys from 9 days to 4 days", uses: [] },
        { fact_id: "F99", text: "Joined Infosys", uses: [] },
        { fact_id: "F6", text: "Launched dashboards for 40 merchants", uses: ["H1"] }, // a result from another job
      ],
      new_bullets: [
        { under: "NEW", text: "Launched a UPI checkout for Infosys", uses: ["H1"] },
        { under: "NEW", text: "Won an award at Infosys", uses: [] },
        { under: "CERT", text: "AWS Certified Solutions Architect", uses: ["H1"] },
      ],
    });
    const every = [...bad.updated_bullets.map((u) => `u:${u.fact_id}`), ...bad.new_bullets.map((_, i) => `n:${i}`)];
    const out = merge(newJob(), bad, every);
    expect(out.updatedGraph).toEqual(merge(newJob()).updatedGraph); // exactly what they typed
    expect(out.accepted).toEqual([]);
    expect(out.leftOut).toBe(4);
    expect(JSON.stringify(out)).not.toMatch(/Infosys|AWS|2015/);
  });
});

describe("suggested wording", () => {
  const good = reply({
    updated_bullets: [
      { fact_id: "F3", text: "Managed merchant onboarding, cutting time from 9 days to 4 days", uses: [] },
      { fact_id: "F4", text: "Led weekly reports for the category team", uses: [] },
    ],
    new_bullets: [{ under: "NEW", text: "Owned the pricing page", uses: ["H2"] }, { under: "F5", text: "Trained 6 store managers", uses: ["N1"] }],
  });
  const input = { ...newJob(), extraNotes: "At Orchid I trained 6 store managers" };
  it("is used when there is nothing to check, and left for the candidate to tick when there is", () => {
    const out = merge(input, good);
    expect(out.updatedBullets.map((b) => [b.key, b.warnings.length > 0])).toEqual([["u:F3", false], ["u:F4", true], ["n:0", true], ["n:1", false]]);
    expect(out.accepted).toEqual(["u:F3", "n:1"]);
    expect(out.updatedBullets[0]).toMatchObject({ role: "Product Manager, Lumen Payments, Bengaluru", before: profile.facts[2].text });
    const [kite, lumen, orchid] = cv(out.updatedGraph);
    expect(kite).toContain("Was responsible for the pricing page");
    expect(lumen).toContain(profile.facts[3].text);
    expect(orchid).toContain("Trained 6 store managers");
    expect(out.unplaced).toEqual([]);
  });
  it("uses exactly what the candidate ticked", () => {
    const out = merge(input, good, ["n:0", "u:F4"]);
    const all = out.updatedGraph.facts.map((f) => f.text);
    expect(all).toEqual(expect.arrayContaining(["Owned the pricing page", "Led weekly reports for the category team", profile.facts[2].text]));
    expect(all).not.toContain("Was responsible for the pricing page");
    expect(out.unplaced).toEqual(["At Orchid I trained 6 store managers"]);
  });
  it("sends no name, email or phone, and only experience lines", () => {
    const p = buildImprovePrompt(profile, { ...input, targetRoleFocus: "Senior Product Manager, Fintech" });
    for (const s of ["F2 (heading)", "H1: Launched", "N1: At Orchid", "MY TARGET: Senior Product Manager, Fintech"]) expect(p).toContain(s);
    for (const s of ["Asha", "example.test", "90000", "BCom"]) expect(p).not.toContain(s);
  });
  it("skips suggestions in the wrong form and reads fenced JSON", () => {
    expect(parseReply("```json\n" + JSON.stringify({ updated_bullets: [{ fact_id: "f3", text: "Managed it", uses: "h1, N2" }, { text: 3 }], new_bullets: null }) + "\n```"))
      .toEqual({ updated_bullets: [{ fact_id: "F3", text: "Managed it", uses: ["H1", "N2"] }], new_bullets: [] });
    expect(parseReply("sorry")).toBeNull();
  });
});

describe("a run", () => {
  function deps(raw: string, over: object = {}) {
    return {
      enabled: () => false, hosted: () => true,
      getApprovedProfile: vi.fn(async () => ({ id: BASE, data: profile })),
      claimHosted: vi.fn(async (): Promise<HostedClaim> => ({ ok: true, runs: 0.25, cap: 5, period_start: PERIOD })),
      releaseHosted: vi.fn(async () => {}),
      completeHosted: vi.fn(async () => ({ raw, model: "m", provider: "gemini", parsed: { ok: false, error: "" } })),
      updateCvData: vi.fn(async (_c: Ctx, _id: string, change: (d: ProfileData) => ProfileData) => { change(profile); return { changed: true }; }),
      ...over,
    } as unknown as ImproveDeps & Record<"claimHosted" | "releaseHosted" | "completeHosted" | "updateCvData", ReturnType<typeof vi.fn>>;
  }
  const RAW = JSON.stringify({ updated_bullets: [{ fact_id: "F3", text: "Managed merchant onboarding, cutting time from 9 days to 4 days", uses: [] }] });

  it("counts a quarter of a run, asks for a short reply without thinking, and saves nothing", async () => {
    const d = deps(RAW);
    const p = await previewImprovement(ctx, newJob(), true, d);
    expect(d.claimHosted).toHaveBeenCalledWith(ctx.userId, 0.25);
    expect(d.completeHosted).toHaveBeenCalledWith(expect.objectContaining({ maxTokens: 4000, noThinking: true }));
    expect(p).toMatchObject({ baseId: BASE, reworded: true, accepted: ["u:F3"] });
    expect(d.updateCvData).not.toHaveBeenCalled();
    await applyImprovement(ctx, newJob(), { baseId: p.baseId, reply: p.reply, accept: p.accepted }, d);
    expect(d.updateCvData).toHaveBeenCalledWith(ctx, BASE, expect.any(Function));
  });
  it("needs no AI, and then calls and counts nothing", async () => {
    const d = deps(RAW);
    expect(await previewImprovement(ctx, newJob(), false, d)).toMatchObject({ reworded: false, updatedBullets: [] });
    expect(d.claimHosted).not.toHaveBeenCalled();
    await expect(previewImprovement(ctx, answers(), false, d)).rejects.toThrow(/Nothing to update/);
  });
  it("finds mistakes in the answers before anything is sent or counted", async () => {
    const d = deps(RAW);
    await expect(previewImprovement(ctx, newJob({ startDate: "" }), true, d)).rejects.toThrow(/started/);
    expect(d.claimHosted).not.toHaveBeenCalled();
  });
  it("hands the run back when the reply cannot be used, and asks for agreement first", async () => {
    const d = deps("not json");
    await expect(previewImprovement(ctx, newJob(), true, d)).rejects.toThrow(/could not be used/);
    expect(d.releaseHosted).toHaveBeenCalledWith(ctx.userId, PERIOD, 0.25);
    const no = deps(RAW, { claimHosted: vi.fn(async () => ({ ok: false, reason: "consent", runs: 0, cap: 5, period_start: PERIOD })) });
    await expect(previewImprovement(ctx, newJob(), true, no)).rejects.toBeInstanceOf(ConsentNeededError);
    expect(no.completeHosted).not.toHaveBeenCalled();
    const spent = deps(RAW, { claimHosted: vi.fn(async () => ({ ok: false, reason: "month", runs: 5, cap: 5, period_start: PERIOD })) });
    await expect(previewImprovement(ctx, newJob(), true, spent)).rejects.toThrow(/1 January.*own words/);
  });
});

describe("thinking on Gemini Flash-Lite", () => {
  const body = (model: string, noThinking?: boolean) => JSON.parse(buildRequest("gemini", model, "k", { systemPrompt: "S", userPrompt: "U", maxTokens: 10, json: true, noThinking }).init.body as string).generationConfig.thinkingConfig;
  it("is turned off only where asked for and only on Flash-Lite", () => {
    expect(body("gemini-3.5-flash-lite", true)).toEqual({ thinkingBudget: 0 });
    expect(body("gemini-3.5-flash-lite")).toBeUndefined();
    expect(body("gemini-3.8-flash", true)).toBeUndefined();
  });
  it("falls back to the model's default if Google refuses the setting, and to nothing else", async () => {
    vi.stubEnv("HOSTED_AI_ENABLED", "1"); vi.stubEnv("HOSTED_GEMINI_API_KEY", "synthetic-key-1234567890");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const bad = (message: string) => new Response(JSON.stringify({ error: { message, status: "INVALID_ARGUMENT" } }), { status: 400 });
    const ok = () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "{}" }] } }] }));
    const run = (replies: Response[]) => { const fetcher = vi.fn<typeof fetch>(async () => replies.shift()!); return { fetcher, p: runHostedCompletion({ systemPrompt: "S", userPrompt: "U", noThinking: true }, { fetcher }) }; };
    const refused = run([bad("Thinking budget 0 is not supported"), ok()]);
    expect((await refused.p).raw).toBe("{}");
    expect(refused.fetcher.mock.calls.map((c) => String(c[1]!.body).includes("thinkingBudget"))).toEqual([true, false]);
    // Nor the medium thinking that preparing an application asks for.
    for (const c of refused.fetcher.mock.calls) expect(c[1]!.body).not.toContain("thinkingLevel");
    const other = run([bad("Bad schema"), ok()]);
    await expect(other.p).rejects.toBeInstanceOf(ByokProviderError);
    expect(other.fetcher).toHaveBeenCalledTimes(1);
  });
});
