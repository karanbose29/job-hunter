/** Finished and current work: what the AI is told, what is corrected, and what is flagged. Invented facts only. */
import { describe, expect, it } from "vitest";
import { checkAims, checkClaims, checkLetter, checkTense, inFactTense, tenseRules, workTimes } from "@/lib/ai/handoff";
import type { Fact } from "@/lib/profile";

const facts = [
  "Travel Desk Specialist Mar 2022 – Present", "Copperleaf Holidays Inc.",
  "Advisory: Act as first contact for senior managers on trip approvals.",
  "Reduced invoice errors by 12%.",
  "Booking Agent / Team Leader Jun 2018 – Feb 2022", "Wrenfield",
  "Led a team of booking agents to uphold reply standards.",
  "Responsible for refunds.",
].map((text, i): Fact => ({ id: `F${i + 1}`, kind: "experience", text }));
const ids = facts.map((f) => f.id);
const messages = (t: string) => checkLetter(t, ids, facts, "Indigo Fern").map((c) => c.message).join(" | ");

describe("current and finished work", () => {
  it("tells the AI which is which, from the wording and then the job's dates", () => {
    expect(workTimes(facts)).toEqual({ now: ["F3"], finished: ["F4", "F7", "F8"] });
    const rules = tenseRules(facts).join("\n");
    expect(rules).toMatch(/FINISHED WORK.*F4, F7, F8/);
    expect(rules).toMatch(/still hold the job in F1 and F2/);
    expect(tenseRules([{ id: "F1", kind: "education", text: "BBA, 2017" }])).toEqual([]);
  });

  it("puts a finished line back in the past", () => {
    const fixed = (o: string, p: string) => inFactTense(o, p);
    expect(fixed("Managed refunds", "Administer refunds in Amadeus")).toBe("Administered refunds in Amadeus");
    expect(fixed("Led a team", "Direct a team of agents")).toBe("Directed a team of agents");
    expect(fixed("Wrote guides", "Build and maintain guides")).toBe("Built and maintained guides");
    expect(fixed("Planned routes", "Plan weekly routes")).toBe("Planned weekly routes");
  });

  it("leaves current work, nouns and words it does not know alone", () => {
    for (const [o, p] of [["Lead a team", "Manage a team"], ["Reporting: Design dashboards", "Build dashboards"], ["Reduced support tickets by 9%", "Support tickets reduced by 9%"],
      ["Led hiring", "Lead generation and hiring"], ["Led a team", "Led a team of agents"], ["Managed refunds", "Refund handling in Amadeus"], ["", "Manage refunds"]]) expect(inFactTense(o, p)).toBe(p);
  });

  it("sees the verb after a label", () => {
    expect(checkTense("Advisory: Act as first contact", "Advised managers on trips")[0].message).toMatch(/work you do now/);
    expect(checkTense("Advisory: Act as first contact", "Advise managers on trips")).toEqual([]);
  });

  it("flags a current job told as over, but not an earlier one", () => {
    expect(messages("At Copperleaf Holidays, I served as a Travel Desk Specialist.")).toMatch(/still hold this job.*"I served"/);
    expect(messages("At Copperleaf Holidays, I work as a Travel Desk Specialist.")).toBe("");
    expect(messages("At Wrenfield, I worked as a Booking Agent.")).toBe("");
    expect(messages("Before Copperleaf Holidays, I worked at Wrenfield.")).toBe("");
  });
});

describe("warnings that were not about the candidate", () => {
  const ad = "Indigo Fern needs a Corporate Travel Partner and Visa Officer.";
  const letter = (t: string, cite = ["F7"]) => checkClaims(t, cite, facts, [], ["Indigo Fern"], { employer: "Indigo Fern", ad }).map((c) => c.message).join(" | ");
  it("accepts a name from the ad only where the letter says what the employer needs", () => {
    expect(letter("Indigo Fern needs a Corporate Travel Partner. I led a team of booking agents.")).toBe("");
    expect(letter("I led a team as Corporate Travel Partner.")).toMatch(/Names not in the cited facts/);
    expect(letter("Indigo Fern needs a Certified Globe Planner. I led a team.")).toMatch(/Names not in the cited facts/);
  });
  it("reads senior managers as other people, when a fact names them", () => {
    expect(letter("I led a team and advise senior leaders.")).toMatch(/senior/);
    const own = [...facts, { id: "F9", kind: "experience" as const, text: "Brief senior leaders each week." }];
    const run = (t: string) => checkClaims(t, ["F7"], own, [], ["Indigo Fern"], { employer: "Indigo Fern", ad }).map((c) => c.message).join(" | ");
    expect(run("I led a team and brief senior leaders.")).toBe("");
    expect(run("I led a team as a senior agent and brief senior leaders.")).toMatch(/senior/);
  });
  it("takes directing a team for leading it, and a greeting for a greeting", () => {
    expect(letter("Dear Indigo Fern Team,\n\nI directed a team of booking agents.")).toBe("");
    expect(letter("I directed refunds.", ["F8"])).toMatch(/directed/);
  });
  it("reads the job applied for as its title, not as a claim", () => {
    const run = (t: string) => checkClaims(t, ["F8"], facts, [], ["Indigo Fern", "Senior Accountant"], { employer: "Indigo Fern" }).map((c) => c.message).join(" | ");
    expect(run("I am applying for the Senior Accountant role at Indigo Fern.")).toBe("");
    expect(run("My refunds work fits the Senior Accountant position at Indigo Fern.")).toBe("");
    expect(run("I was a Senior Accountant.")).toMatch(/senior/);
  });
  it("takes maintaining for upholding", () => {
    expect(checkAims("Led a team of agents to maintain reply standards", ["F7"], facts)).toEqual([]);
    expect(checkAims("Led a team of agents to maintain revenue", ["F4"], facts)).toHaveLength(1);
  });
});
