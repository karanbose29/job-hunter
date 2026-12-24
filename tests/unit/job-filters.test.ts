import { describe, expect, it } from "vitest";
import { cityCondition, exactLike, locationOptions, profilePlaces, readQuickFilters } from "@/lib/sources/job-filters";

describe("Jobs quick filters", () => {
  it("offers the candidate's own cities first, merged with the usual places", () => {
    expect(locationOptions(["Bangalore", "Kochi"]).slice(0, 4)).toEqual(["Bengaluru", "Kochi", "Remote", "Hyderabad"]);
    expect(locationOptions([]).length).toBe(7);
    expect(new Set(locationOptions(["bengaluru", "Bengaluru"])).size).toBe(locationOptions(["bengaluru"]).length);
  });

  it("starts from the places on the profile, unless they take in a whole country", () => {
    expect(profilePlaces("Remote in India, Bangalore, Gurgaon")).toEqual(["Remote", "Bengaluru", "Delhi NCR"]);
    expect(profilePlaces("Bengaluru, Anywhere in India")).toEqual([]);
    expect(profilePlaces("")).toEqual([]);
  });

  it("matches other spellings, and Remote also by work mode", () => {
    expect(cityCondition([])).toBeNull();
    expect(cityCondition(["Delhi NCR"])).toBe('location.ilike."%delhi%",location.ilike."%gurgaon%",location.ilike."%gurugram%",location.ilike."%noida%"');
    expect(cityCondition(["Remote"])).toBe('location.ilike."%remote%",workplace.eq.remote');
    expect(cityCondition(["Kochi"])).toBe('location.ilike."%kochi%"');
  });

  it("reads the URL and drops what it does not expect", () => {
    expect(readQuickFilters({ city: ["Pune", "Pune", "a),title.eq.x,(b"], mode: "hybrid", days: "7", company: " Acme " }))
      .toEqual({ city: ["Pune", "a title.eq.x b"], mode: "hybrid", days: 7, company: "Acme" });
    expect(readQuickFilters({ city: "Remote", mode: "office", days: "30", company: "" })).toEqual({ city: ["Remote"], mode: undefined, days: undefined, company: undefined });
    expect(readQuickFilters({ city: Array.from({ length: 20 }, (_, i) => `C${i}`) }).city).toHaveLength(8);
  });

  it("compares a company name exactly", () => {
    expect(exactLike("50%_Co\\")).toBe("50\\%\\_Co\\\\");
  });
});
