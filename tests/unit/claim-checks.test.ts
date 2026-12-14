/** Claim checks on wording as a model really writes it: no false alarms, and nothing borrowed from the job ad. Synthetic data only. */
import { describe, expect, it } from "vitest";
import { barelyReworded, checkAims, checkClaims, checkLetter, checkTense, withoutFactLabels, type HandoffRequest } from "@/lib/ai/handoff";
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
    expect(checkTense("Reduced refund delays by 8%", "Optimize refunds to reduce delays by 8%")).toHaveLength(1);
    expect(checkTense("Ran weekly surveys", "Conduct weekly surveys")).toHaveLength(1);
    expect(checkTense("Led a team", "Lead a team")[0].message).toMatch(/still do it/);
  });
  it("is quiet when the tense is kept or unclear", () => {
    for (const [a, b] of [["Led a team", "Drove a team"], ["Reduced costs", "Cut costs"], ["Lead a team", "Manage a team"], ["Responsible for billing", "Managed billing"], ["", "Led"], ["Lead a team", "Experienced in leading a team"], ["टीम का नेतृत्व", "Led a team"]]) expect(checkTense(a, b)).toEqual([]);
  });
});

it("the prompt asks for neither", () => {
  const req = { id: "r", job_snapshot: { title: "PM", company: "Acme Pay", location: null, description: "x" }, profile_header: { skills: [] }, facts: [] } as unknown as HandoffRequest;
  const p = buildHuntPrompt(req, []);
  expect(p).toMatch(/cross-functional, global, strategic or enterprise/);
  expect(p).toMatch(/Open each line in the same tense as its fact/);
  expect(p).toMatch(/never write one \(like F4\)/);
});

describe("our fact ids inside the wording", () => {
  const strip = (t: string, words = "") => withoutFactLabels(t, ["F1", "F4", "F11", "F36"], words);
  it("are taken out, however they are cited", () => {
    expect(strip("As a Team Leader F4, I run billing F11. I also ran surveys F36.")).toBe("As a Team Leader, I run billing. I also ran surveys.");
    expect(strip("I run billing (F4, F11) and surveys [F36].")).toBe("I run billing and surveys.");
    expect(strip("I run billing (based on fact F4 and F11).")).toBe("I run billing.");
    expect(strip("I run billing F4 and F11.\n\nRegards")).toBe("I run billing.\n\nRegards");
    expect(strip("F4: Run billing")).toBe("Run billing");
  });
  it("leave real words, other ids and plain text alone", () => {
    expect(strip("I hold an F1 visa and ran billing F4.", "Needs an F1 visa")).toBe("I hold an F1 visa and ran billing.");
    expect(strip("I used the F2 key and the HF4 model, F45.")).toBe("I used the F2 key and the HF4 model, F45.");
    const plain = "I run billing, surveys and support.\n\nHappy to talk.";
    expect(strip(plain)).toBe(plain);
  });
});

describe("numbers and names at the end of a sentence", () => {
  it("are read without the full stop", () => {
    expect(said("Ran billing in 2022 for Globex Ltd", "I ran billing for Globex Ltd. Furthermore, I started in 2022.")).toBe("");
    expect(said("Ran billing", "I ran billing in 2021, then left.")).toMatch(/Numbers not in the cited facts: 2021\. Possible/);
  });
});

describe("purposes and results added to a CV line", () => {
  const aims = (fact: string, line: string) => checkAims(line, ["F1"], [{ id: "F1", kind: "achievement", text: fact }] as Fact[]).map((c) => c.message).join();
  it("are flagged when the fact does not state them", () => {
    expect(aims("Run billing for a 12 member team", "Run billing for a 12 member team to protect recurring revenue.")).toMatch(/"to protect recurring revenue"/);
    expect(aims("Ran surveys to identify repeat issues", "Ran surveys to identify repeat issues and detect early risks.")).toMatch(/: "detect early risks"/);
    expect(aims("Built a ticket tool", "Built a ticket tool, improving visibility")).toMatch(/improving visibility/);
  });
  it("are fine when it does, and other uses of the words are left alone", () => {
    expect(aims("Reduced refund delays by 8% through coaching", "Used coaching to reduce refund delays by 8%")).toBe("");
    expect(aims("Use trends to drive corrective actions", "Use trends, driving corrective actions")).toBe("");
    expect(aims("Ran training", "Ran training and support for new starters to the team")).toBe("");
    expect(aims("Reduced delays through coaching", "Change rotas and deliver coaching to reduce delays")).toBe("");
    expect(aims("Reported to clients", "Reported to clients every week")).toBe("");
  });
});

describe("true wording that used to be flagged", () => {
  it("accepts another word for the same result, and a plural of the same initials", () => {
    expect(said("Reduced refund delays by 8%", "Cut refund delays by 8%")).toBe("");
    expect(said("Grew sign-ups by 8%", "Increased sign-ups by 8%")).toBe("");
    expect(said("Own KPI reviews", "Run reviews of KPIs")).toBe("");
    expect(said("Built cutting-edge tools", "Reduced costs with tools")).toMatch(/Results.*reduced/);
    expect(said("Reduced refund delays by 8%", "Increased refunds by 8%")).toMatch(/Results.*increased/);
  });
  it("leaves the role's needs out of the candidate's claims", () => {
    expect(said("Ran sprint planning", "This role requires a person to lead global programs and improve margins. I ran sprint planning.", { employer: "Acme Pay" })).toBe("");
  });
});

it("a joining word is not a rewording", () => {
  expect(barelyReworded("Drive sign-ups through reviews and coaching.", "Drive sign-ups using reviews, coaching")).toBe(true);
  expect(barelyReworded("Drive sign-ups through reviews", "Raise sign-ups through reviews")).toBe(false);
  expect(barelyReworded("Built with and by", "Built")).toBe(true);
});

describe("a letter's own sentences", () => {
  const facts = [{ id: "F1", kind: "achievement", text: "Developed and implemented rota templates" }, { id: "F2", kind: "achievement", text: "Run weekly reviews" }] as Fact[];
  const letter = (t: string) => checkLetter(t, ["F1", "F2"], facts, "Acme Pay").map((c) => c.message).join(" | ");
  it("flag finished work told as current, and purposes from the job ad", () => {
    expect(letter("I develop and implement rota templates.")).toMatch(/still do it: "I develop", "I implement"/);
    expect(letter("I run weekly reviews to ensure data-driven growth and track tight targets.")).toMatch(/"to ensure data-driven growth", "track tight targets"/);
  });
  it("are left alone when true, about the employer, or looking ahead", () => {
    expect(letter("I developed rota templates and I run weekly reviews.")).toBe("");
    expect(letter("Acme Pay needs someone to improve margins. This role exists to protect revenue.")).toBe("");
    expect(letter("I would welcome the chance to support your team and improve reviews.")).toBe("");
  });
});
