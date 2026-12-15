import { describe, expect, it } from "vitest";
import { locationFromCv, missingPreferences, prefillFromCv, rolesFromCv } from "@/lib/prefill";
import { preferencesSchema, profileDataSchema } from "@/lib/profile";

const cv = (headline: string, location = "", experience = "") =>
  profileDataSchema.parse({ headline, location, facts: experience ? [{ id: "F1", kind: "experience", text: experience }] : [] });

describe("roles from a CV", () => {
  it("takes listed roles from the line under the name, other names included", () => {
    expect(rolesFromCv(cv("Senior Product Manager"))).toEqual(["Product manager", "Senior product manager"]);
    expect(rolesFromCv(cv("Founder & CEO | Startup mentor"))).toEqual(["Chief executive officer"]);
    expect(rolesFromCv(cv("HR Business Partner"))).toEqual(["HR business partner"]);
  });
  it("adds the first experience line's title, and keeps to three", () => {
    expect(rolesFromCv(cv("Founder & CEO", "", "Chief Operating Officer, Example Co, 2019 - Present"))).toEqual(["Chief executive officer", "Chief operating officer"]);
    expect(rolesFromCv(cv("Senior Product Manager", "", "Data Scientist, Example Co, 2019 - Present"))).toHaveLength(3);
  });
  it("leaves titles that are not on the list for the candidate to choose", () => {
    expect(rolesFromCv(cv("Assistant Manager HR"))).toEqual([]);
    expect(rolesFromCv(cv(""))).toEqual([]);
  });
});

describe("location from a CV", () => {
  it("uses the list's name for a city", () => {
    expect(locationFromCv(cv("", "Bangalore"))).toBe("Bengaluru");
    expect(locationFromCv(cv("", "Gurgaon"))).toBe("Delhi NCR");
    expect(locationFromCv(cv("", "Remote"))).toBe("Remote in India");
  });
  it("keeps a city that is not on the list as written", () => {
    expect(locationFromCv(cv("", "Kochi"))).toBe("Kochi");
    expect(locationFromCv(cv(""))).toBe("");
  });
});

describe("prefill", () => {
  it("fills only what the candidate has not chosen, and nothing else", () => {
    const data = cv("Senior Product Manager", "Bangalore");
    expect(prefillFromCv(preferencesSchema.parse({}), data)).toEqual(preferencesSchema.parse({ desired_roles: "Product manager, Senior product manager", locations: "Bengaluru" }));
    const chosen = preferencesSchema.parse({ desired_roles: "Strategy manager", locations: "Pune", notice_period: "1 month" });
    expect(prefillFromCv(chosen, data)).toEqual(chosen);
  });
  it("names what is missing before approval", () => {
    expect(missingPreferences(preferencesSchema.parse({}))).toEqual(["roles", "locations"]);
    expect(missingPreferences(preferencesSchema.parse({ desired_roles: "CEO" }))).toEqual(["locations"]);
    expect(missingPreferences(preferencesSchema.parse({ desired_roles: "CEO", locations: "Pune" }))).toEqual([]);
  });
});
