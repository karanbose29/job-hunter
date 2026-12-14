/** Claim checks on wording as a model really writes it: no false alarms, and nothing borrowed from the job ad. Synthetic data only. */
import { describe, expect, it } from "vitest";
import { checkClaims, checkTense, type HandoffRequest } from "@/lib/ai/handoff";
import type { Fact } from "@/lib/profile";
import { buildHuntPrompt } from "@/lib/services/hunt";

const said = (fact: string, text: string, about: Parameters<typeof checkClaims>[5] = {}, skills: string[] = []) =>
  checkClaims(text, ["F1"], [{ id: "F1", kind: "achievement", text: fact } as Fact], skills, ["Acme Pay", "Program Manager"], about).map((c) => c.message).join(" | ");

describe("responsibility words", () => {
  it("accepts the same duty in another tense, and managing for leading", () => {
    expect(said("Lead daily operations for a 12 member team", "Led daily operations for a 12 member team")).toBe("");
    expect(said("Currently leading a 12 member team", "Led a 12 member team")).toBe("");
    expect(said("Led vendor onboarding", "Managed vendor onboarding")).toBe("");
    expect(said("Manage a help desk", "Managed a help desk")).toBe("");
    expect(said("Oversee billing", "Oversaw billing")).toBe("");
    expect(said("Own the refund process", "Owned the refund process")).toBe("");
  });
  it("still flags a duty the fact does not have", () => {
    for (const fact of ["Supported the operations team", "Ran lead generation campaigns", "Worked with the Team Lead on reports", "Follow up on sales leads", "Lead generation for B2B clients", "Reported to lead engineer"]) {
      expect(said(fact, "Led the operations team"), fact).toMatch(/Responsibility words.*\bled\b/);
    }
    expect(said("Assisted with vendor onboarding", "Managed vendor onboarding")).toMatch(/managed/);
    // Managing a process is not leading people.
    expect(said("Managed a ticket queue", "Led a ticket team")).toMatch(/\bled\b/);
    expect(said("Used my own laptop", "Owned the laptop budget")).toMatch(/owned/);
  });
});

describe("what the employer needs", () => {
  const fact = "Ran sprint planning for a support team";
  const employer = { employer: "Acme Pay" };
  it("is not read as the candidate's result or duty", () => {
    expect(said(fact, "Acme Pay's need for someone to lead programs and drive process optimization matches my work on sprint planning.", employer)).toBe("");
    expect(said(fact, "Acme Pay is looking for a person to increase global revenue. I ran sprint planning for a support team.", employer)).toBe("");
  });
  it("stops at the candidate's own words, and needs a plain statement of need", () => {
    expect(said(fact, "Acme Pay needs better planning, and I increased revenue.", employer)).toMatch(/Results.*increased/);
    expect(said(fact, "Acme Pay needs better planning. Increased revenue every year.", employer)).toMatch(/Results.*increased/);
    expect(said(fact, "Acme Pay would gain a leader who increased revenue.", employer)).toMatch(/Results.*increased/);
    expect(said(fact, "Acme Pay needs the 40% growth that my team had.", employer)).toMatch(/Numbers.*40%/);
    expect(said(fact, "Acme Pay needs process optimization.")).toMatch(/Results/); // CV lines have no employer to speak of
  });
  it("copes with odd company names", () => {
    expect(said(fact, "A+B (India)'s need for optimization matches my work.", { employer: "A+B (India)" })).not.toMatch(/Results/);
    expect(said(fact, "I ran sprint planning.", { employer: " " })).toBe("");
  });
});

describe("scope borrowed from the job ad", () => {
  it("is flagged unless the facts or skills say it", () => {
    expect(said("Lead support for a 12 member team", "Lead cross-functional delivery for a 12 member team")).toMatch(/Scope not in the cited facts: cross-functional/);
    expect(said("Planned launches", "Planned global, enterprise-wide launches")).toMatch(/global, enterprise-wide/);
    expect(said("Planned cross functional launches", "Planned cross-functional launches")).toBe("");
    expect(said("Ran global launches", "Ran launches globally")).toBe("");
  });
  it("in a CV line must come from that line's own fact; in a letter, from anything the candidate approved", () => {
    const skill = ["Cross-functional collaboration"];
    expect(said("Planned launches", "Planned cross-functional launches", {}, skill)).toMatch(/Scope/);
    expect(said("Planned launches", "I planned cross-functional launches.", { employer: "Acme Pay" }, skill)).toBe("");
    expect(said("Planned launches", "I planned global launches.", { employer: "" }, skill)).toMatch(/Scope not in your facts: global/);
    const facts = [{ id: "F1", kind: "achievement", text: "Planned launches" }, { id: "F2", kind: "achievement", text: "Ran end-to-end billing" }] as Fact[];
    expect(checkClaims("I planned launches and ran end-to-end billing.", ["F1"], facts, [], [], { employer: "Acme Pay" })).toEqual([]);
  });
});

describe("tense", () => {
  it("flags current work put in the past, and past work put in the present", () => {
    expect(checkTense("Lead weekly planning", "Led weekly planning")[0].message).toMatch(/work you do now/);
    expect(checkTense("• Use weekly trends", "Utilized weekly trends")).toHaveLength(1);
    expect(checkTense("Led a team", "Lead a team")[0].message).toMatch(/still do it/);
  });
  it("is quiet when the tense is kept or unclear", () => {
    for (const [a, b] of [["Led a team", "Drove a team"], ["Lead a team", "Manage a team"], ["Responsible for billing", "Managed billing"], ["", "Led"], ["Lead a team", "Experienced in leading a team"], ["टीम का नेतृत्व", "Led a team"]]) expect(checkTense(a, b)).toEqual([]);
  });
});

it("the prompt asks for neither", () => {
  const req = { id: "r", job_snapshot: { title: "PM", company: "Acme Pay", location: null, description: "x" }, profile_header: { skills: [] }, facts: [] } as unknown as HandoffRequest;
  const p = buildHuntPrompt(req, []);
  expect(p).toMatch(/cross-functional, global, strategic or enterprise/);
  expect(p).toMatch(/Keep each fact's tense/);
});
