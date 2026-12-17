import { describe, expect, it } from "vitest";
import { keyOf, lowerNote, placeOf, ruleLabel, rulesFor, ruleValue, type SortRule } from "@/lib/sort-rules";

const rule = (kind: SortRule["kind"], value: string): SortRule => ({ id: `${kind}-${value}`, kind, value, match_key: keyOf(kind, value), created_at: "" });
const job = { company: "Swiggy Pvt. Ltd.", title: "Senior  Product Manager", location: "Bengaluru, Karnataka, India" };

describe("sort-lower rules", () => {
  it("takes the place from the location's first part", () => {
    expect(placeOf("Bengaluru, Karnataka, India")).toBe("Bengaluru");
    expect(placeOf("Remote (India)")).toBe("Remote (India)");
    expect(placeOf("  ")).toBeNull();
    expect(placeOf(null)).toBeNull();
    expect(ruleValue("place", { company: "A", title: "B" })).toBeNull();
  });

  it("matches companies by any spelling, and places and titles ignoring case and spaces", () => {
    expect(rulesFor(job, [rule("company", "Swiggy")]).length).toBe(1);
    expect(rulesFor(job, [rule("place", "bengaluru")]).length).toBe(1);
    expect(rulesFor(job, [rule("title", "senior product manager")]).length).toBe(1);
    expect(rulesFor(job, [rule("title", "Product Manager"), rule("place", "Mumbai"), rule("company", "Swiggy Instamart")])).toEqual([]);
  });

  it("says what a rule does and what it moved", () => {
    expect(ruleLabel(rule("company", "Swiggy"))).toBe("Jobs at Swiggy");
    expect(ruleLabel(rule("place", "Bengaluru"))).toBe("Jobs in Bengaluru");
    expect(ruleLabel(rule("title", "Senior PM"))).toBe("Jobs titled Senior PM");
    expect(lowerNote([rule("company", "Swiggy"), rule("place", "Bengaluru")])).toBe("Sorted lower: Swiggy, Bengaluru");
    expect(lowerNote([])).toBeNull();
  });
});
