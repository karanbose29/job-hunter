/** Sorting Jobs and Hunt by fit and pay: reading the sort, the pay key, and page cursors. Synthetic data only. */
import { describe, expect, it } from "vitest";
import { HUNT_SORTS, fitPct, homeCurrency, payKey, readSort } from "@/lib/fit/order";
import { beyond, decodeCursorValues, encodeCursor } from "@/lib/services/paging";
import { readFileSync } from "node:fs";
import { draftProfileFromText } from "@/lib/cv/parse";
import { preferencesSchema } from "@/lib/profile";

describe("readSort", () => {
  it("defaults to best fit, and accepts only the offered orders", () => {
    expect(readSort(undefined)).toBe("fit");
    expect(readSort("pay")).toBe("pay");
    expect(readSort("newest")).toBe("newest");
    expect(readSort("newest", HUNT_SORTS)).toBe("fit");
    expect(readSort(["pay"])).toBe("fit");
    expect(readSort("salary")).toBe("fit");
  });
});

describe("pay key", () => {
  it("takes the candidate's currency from their pay preference, else rupees", () => {
    expect(homeCurrency({ salary_preference: "$150K a year" })).toBe("USD");
    expect(homeCurrency({ salary_preference: "" })).toBe("INR");
    expect(homeCurrency({ salary_preference: "negotiable" })).toBe("INR");
  });

  it("keeps the yearly top of the range, in its own currency", () => {
    expect(payKey("₹40L - ₹55L", "INR")).toEqual({ pay_currency: "INR", pay_year_max: 5_500_000, pay_home: true });
    expect(payKey("2.5 lakh per month", "INR")).toEqual({ pay_currency: "INR", pay_year_max: 3_000_000, pay_home: true });
    expect(payKey("$172K - $280K", "INR")).toEqual({ pay_currency: "USD", pay_year_max: 280_000, pay_home: false });
  });

  it("has nothing for pay that is missing or cannot be read", () => {
    const none = { pay_currency: null, pay_year_max: null, pay_home: null };
    expect(payKey(null, "INR")).toEqual(none);
    expect(payKey("Competitive", "INR")).toEqual(none);
    expect(payKey("$40 an hour", "INR")).toEqual(none);
  });
});

describe("fit %", () => {
  const profile = draftProfileFromText(readFileSync("fixtures/synthetic-cv.txt", "utf8"), new Date("2026-12-10")).data;
  const prefs = preferencesSchema.parse({ locations: "Bengaluru" });
  it("is the share of the posting's requirements the profile shows, or null when none can be read", () => {
    const description = readFileSync("fixtures/sample-job.txt", "utf8");
    const pct = fitPct(profile, prefs, { title: "Product Manager", company: "Acme Pay", location: "Bengaluru", description });
    expect(pct).toBeGreaterThan(0);
    expect(pct).toBeLessThan(100);
    expect(fitPct(profile, prefs, { title: "Product Manager", company: "Acme", location: null, description: "" })).toBeNull();
  });
});

describe("page cursors over several sort columns", () => {
  const id = "11111111-1111-4111-8111-111111111111";

  it("round-trips numbers and timestamps, and refuses cursors made for another order", () => {
    const c = encodeCursor({ values: ["80", "2026-12-19T10:00:00.123+00:00"], id });
    expect(decodeCursorValues(c, 2)).toEqual({ values: ["80", "2026-12-19T10:00:00.123+00:00"], id });
    expect(decodeCursorValues(c, 1)).toBeNull();
    expect(decodeCursorValues(encodeCursor({ t: "2026-12-19T10:00:00Z", id }), 1)).toEqual({ values: ["2026-12-19T10:00:00Z"], id });
  });

  it("refuses values that could change the filter", () => {
    expect(decodeCursorValues(Buffer.from(`80",id.gt.0|${id}`).toString("base64url"), 1)).toBeNull();
    expect(decodeCursorValues(Buffer.from(`x|${id}`).toString("base64url"), 1)).toBeNull();
  });

  it("builds the same filter as before for one column, and nests for more", () => {
    expect(beyond(["first_seen_at"], ["2026-12-19T10:00:00Z"], id, "older"))
      .toBe(`first_seen_at.lt."2026-12-19T10:00:00Z",and(first_seen_at.eq."2026-12-19T10:00:00Z",id.lt.${id})`);
    expect(beyond(["fit_rank", "first_seen_at"], ["80", "2026-12-19T10:00:00Z"], id, "newer"))
      .toBe(`fit_rank.gt."80",and(fit_rank.eq."80",or(first_seen_at.gt."2026-12-19T10:00:00Z",and(first_seen_at.eq."2026-12-19T10:00:00Z",id.gt.${id})))`);
  });
});
