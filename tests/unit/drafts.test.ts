import { describe, expect, it } from "vitest";
import { buildDraft, gapParts, gapsIn, mailtoHref, pickFacts, resolveDraft, starterAnswers } from "@/lib/prep/drafts";
import { emptyProfile, preferencesSchema, profileDataSchema } from "@/lib/profile";

const profile = profileDataSchema.parse({
  full_name: "Asha Rao", headline: "Senior Product Manager", email: "asha.rao@example.com",
  facts: [
    { id: "F1", kind: "summary", text: "Product manager with B2B SaaS and payments experience" },
    { id: "F2", kind: "experience", text: "Senior Product Manager, Lumen Payments, Bengaluru, Jan 2021 - Present" },
    { id: "F3", kind: "achievement", text: "Cut merchant onboarding time from 9 days to 4 days" },
    { id: "F4", kind: "achievement", text: "Ran discovery interviews with 40 merchants" },
    { id: "F5", kind: "achievement", text: "Built SQL dashboards in Looker" },
    { id: "F6", kind: "education", text: "MBA, IIM Kozhikode, 2015 - 2017" },
  ],
});
const job = { title: "Product Manager", company: "Example Fintech" };

describe("B3 drafts", () => {
  it("quotes approved facts word for word and nothing else", () => {
    const d = buildDraft("outreach", profile, job);
    expect(d.fact_ids).toEqual(["F3", "F4"]);
    expect(d.body).toContain("- Cut merchant onboarding time from 9 days to 4 days.");
    expect(d.body).toContain("- Ran discovery interviews with 40 merchants.");
    expect(d.body).not.toContain("SQL");
    expect(d.body).toContain("I'm a senior Product Manager");
    expect(d.subject).toBe("Product Manager: introduction from Asha Rao");
    expect(d.body).toContain("Two things from my experience that seem relevant");
    expect(buildDraft("outreach", profile, job, ["F5"]).body).toContain("One thing from my experience that seems relevant");
    // Every number in the draft comes from a cited fact.
    const numbers = d.body.match(/\d+/g) ?? [];
    expect(numbers.every((n) => ["F3", "F4"].some((id) => profile.facts.find((f) => f.id === id)!.text.includes(n)))).toBe(true);
  });

  it("prefers the fit check's evidence, ignoring unknown ids and education", () => {
    expect(pickFacts(profile, ["F5", "F99", "F6", "F5"]).map((f) => f.id)).toEqual(["F5"]);
    expect(buildDraft("follow_up", profile, job, ["F5"]).body).toContain("- Built SQL dashboards in Looker.");
  });

  it("leaves gaps in brackets instead of inventing them", () => {
    const empty = buildDraft("outreach", emptyProfile(), job);
    expect(gapsIn(empty.body)).toEqual(["[name]", "[what you do now]", "[one thing you have done that fits this role, in your own words]", "[your name]"]);
    expect(gapsIn(buildDraft("thank_you", profile, job).body)).toContain("[day]");
    expect(buildDraft("thank_you", profile, job).fact_ids).toEqual([]);
  });

  it("starts common answers from the profile and preferences, with gaps where they say nothing", () => {
    const a = starterAnswers(profile, preferencesSchema.parse({ notice_period: "60 days", salary_preference: "₹40 LPA", locations: "Bengaluru", work_arrangement: "hybrid" }));
    const by = Object.fromEntries(a.map((x) => [x.question, x]));
    expect(by["Tell us about yourself"].answer).toBe("I'm a senior Product Manager. Product manager with B2B SaaS and payments experience. Cut merchant onboarding time from 9 days to 4 days. Ran discovery interviews with 40 merchants.");
    expect(by["Tell us about yourself"].fact_ids).toEqual(["F1", "F3", "F4"]);
    expect(by["What is your notice period?"].answer).toBe("60 days.");
    expect(by["Where do you want to work?"].answer).toBe("Bengaluru, hybrid preferred");
    const blank = starterAnswers(emptyProfile(), preferencesSchema.parse({}));
    expect(blank.every((x) => gapsIn(x.answer).length > 0)).toBe(true);
  });

  it("opens the candidate's email app with no recipient", () => {
    const href = mailtoHref("Hi & thanks", "Line 1\nLine 2");
    expect(href).toBe("mailto:?subject=Hi%20%26%20thanks&body=Line%201%0ALine%202");
  });
});

describe("the dashboard's draft preview", () => {
  it("splits a draft into plain text and [gaps]", () => {
    expect(gapParts("Hello [name],\nThanks for [day].")).toEqual([
      { text: "Hello ", gap: false }, { text: "[name]", gap: true }, { text: ",\nThanks for ", gap: false }, { text: "[day]", gap: true }, { text: ".", gap: false },
    ]);
    expect(gapParts("No gaps here.")).toEqual([{ text: "No gaps here.", gap: false }]);
  });

  it("shows the saved text over the template, and the template otherwise", () => {
    const own = { subject: "Mine", body: "My words", updated_at: "2026-12-10T00:00:00Z" };
    expect(resolveDraft("follow_up", own, profile, job)).toMatchObject({ subject: "Mine", body: "My words", saved: true });
    const fresh = resolveDraft("follow_up", undefined, profile, job);
    expect(fresh).toMatchObject({ saved: false, ...buildDraft("follow_up", profile, job) });
    expect(resolveDraft("thank_you", undefined, null, job).body).toContain("[your name]");
  });
});
