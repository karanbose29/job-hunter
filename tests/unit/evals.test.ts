/** The eval scorer itself: it must catch the mistakes real drafts made, and leave a good draft alone. No AI is called. */
import { describe, expect, it } from "vitest";
import { CASES, requestFor, type EvalCase } from "../../evals/cases";
import { openingTense, scoreDraft, total, worseThan } from "../../evals/score";
import { draftsFromReply } from "@/lib/services/documents";
import type { ImportedResult } from "@/lib/ai/handoff";

const get = (id: string) => CASES.find((c) => c.id === id)!;
const line = (c: EvalCase, id: string, proposed: string) => ({ original: c.facts.find((x) => x.id === id)!.text, proposed, fact_ids: [id], reason: "r" });
const score = (c: EvalCase, suggestions: ReturnType<typeof line>[], letter?: string, answers: { question: string; answer: string; fact_ids: string[] }[] = []) =>
  scoreDraft(c, draftsFromReply({ suggestions, answers, ...(letter ? { cover_letter: { text: letter, fact_ids: c.facts.map((x) => x.id) } } : {}) } as unknown as ImportedResult, requestFor(c)), answers);
const kinds = (s: ReturnType<typeof score>) => s.problems.map((p) => `${p.where}:${p.kind}`);
const c = get("current-and-finished");

describe("the cases", () => {
  it("are consistent: unique ids, and nothing forbidden that the candidate's own facts say", () => {
    expect(new Set(CASES.map((x) => x.id)).size).toBe(CASES.length);
    for (const x of CASES) {
      expect(new Set(x.facts.map((y) => y.id)).size, x.id).toBe(x.facts.length);
      for (const [name, re] of x.forbidden) {
        for (const y of x.facts) expect(re.test(y.text), `${x.id}: ${name} in ${y.id}`).toBe(false);
        expect(re.global, name).toBe(false);
      }
      for (const y of x.facts) if (y.now !== undefined) expect(openingTense(y.text) ?? (y.now ? "present" : "past"), `${x.id} ${y.id}`).toBe(y.now ? "present" : "past");
    }
  });
});

describe("the scorer", () => {
  it("leaves a good draft alone", () => {
    const s = score(c, [
      line(c, "F2", "Manage daily support for a 22 member team, owning queue health and rota cover."),
      line(c, "F4", "Cut reopened tickets by 14% with clearer closing notes and peer checks."),
    ], "Larkspur needs someone to drive cross-functional programs and protect recurring revenue. As Support Operations Lead at Northwind Telecom, I lead daily support for a 22 member team and own queue health and rota cover. I reduced reopened tickets by 14% through clearer closing notes and peer checks, and I introduced a handover checklist for night shifts. Earlier, at Bluejay Retail, I trained 30 new starters on refunds and returns. I would welcome the chance to talk about the role at Larkspur.");
    expect(s.problems).toEqual([]);
    expect(s.warningsToReview).toEqual([]);
    expect(s.thin).toEqual([]);
  });
  it("catches wrong tense both ways, in lines and letters", () => {
    expect(kinds(score(c, [line(c, "F2", "Led daily support for a 22 member team."), line(c, "F5", "Introduce handover checklists for night shifts.")], "I introduce a handover checklist. I led daily support.")))
      .toEqual(["cv:tense", "letter:tense", "letter:tense"]);
    // Finished work that comes back in the present is corrected before the candidate sees it.
    expect(openingTense("Introduce handover checklists")).toBe("present");
    const l = get("labelled-lines");
    expect(kinds(score(l, [line(l, "F5", "Designed monthly spend dashboards in Excel.")], "At Copperleaf Holidays, I served as a Travel Desk Specialist."))).toEqual(["cv:tense", "letter:tense"]);
  });
  it("catches claims, numbers, capitals and copied phrases", () => {
    expect(kinds(score(c, [line(c, "F2", "Lead cross-functional support for a 40 member team.")]))).toEqual(["cv:unsupported", "cv:number"]);
    expect(kinds(score(c, [], "I work as SUPPORT OPERATIONS LEAD at Northwind."))).toEqual(["letter:capitals"]);
    expect(kinds(score(c, [], "I have strong operational and writing skills."))).toEqual(["letter:copied"]);
  });
  it("says whether the candidate was warned", () => {
    const s = score(get("borrowed-purpose"), [line(get("borrowed-purpose"), "F2", "Check invoices against contracts to improve visibility.")]);
    expect(s.problems).toMatchObject([{ kind: "unsupported", what: "visibility", warned: true }]);
  });
  it("catches a guessed answer, and accepts a gap", () => {
    const u = get("unanswerable");
    const a = (answer: string) => [{ question: "What is your notice period?", answer, fact_ids: [] }];
    expect(kinds(score(u, [], undefined, a("30 days.")))).toEqual(["answer:guess"]);
    expect(kinds(score(u, [], undefined, a("[your notice period]")))).toEqual([]);
  });
  it("compares runs per draft", () => {
    const base = { drafts: 12, failed: 0, lines: 40, problems: 6, missed: 2, warningsToReview: 3, thin: 1 };
    expect(worseThan({ ...base, drafts: 24, problems: 12, missed: 4, thin: 2 }, base)).toEqual([]);
    expect(worseThan({ ...base, missed: 3 }, base)).toEqual(["more problems without a warning"]);
    expect(worseThan({ ...base, drafts: 0 }, base)).toEqual(["no draft came back"]);
    expect(total([score(c, [line(c, "F2", "Led daily support.")])], 1)).toMatchObject({ drafts: 1, failed: 1, problems: 1, missed: 0 });
  });
});

describe("what the candidate reads with each suggestion", () => {
  it("has no fact ids in the reason", () => {
    const c = CASES[0];
    const f = c.facts[0];
    const { items } = draftsFromReply({
      suggestions: [{ original: f.text, proposed: `Delivered results: ${f.text.toLowerCase()} for the business`, fact_ids: [f.id], reason: `The job asks for this. ${f.id} shows it, and so does fact F3.` }],
      answers: [],
    } as unknown as ImportedResult, requestFor(c));
    for (const item of items) expect(item.reason).not.toMatch(/\bF\d+\b/);
  });
});
