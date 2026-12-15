import { describe, expect, it } from "vitest";
import { parsePay } from "@/lib/fit/match";
import { ROLE_GROUPS } from "@/lib/preference-lists";
import { addChoices, listedPlace, listedRole, MAX_CHOICES, PAY_CHOICES, payText, readPay, roleName, tidyRole, wantsAbroad } from "@/lib/preference-values";
import { preferencesSchema } from "@/lib/profile";

describe("choices kept as text", () => {
  it("shows saved answers as chosen where they are on the list, and keeps the rest as typed", () => {
    expect(addChoices([], "strategy, Chief Operating Officer, AI Strategy, country manager", listedRole)).toEqual(["strategy", "Chief operating officer", "AI Strategy", "Country manager"]);
    expect(addChoices([], "Bangalore, bengaluru; Remote (India)", listedPlace)).toEqual(["Bengaluru", "Remote (India)"]);
  });
  it("does not widen a typed place to the area that covers it", () => {
    expect(listedPlace("Gurugram")).toBeUndefined();
    expect(listedPlace("Palo Alto")).toBeUndefined();
  });
  it("stops at the most allowed, and the longest ten roles still fit the field", () => {
    const names = ROLE_GROUPS.flatMap((g) => g.roles.map((r) => r.name)).sort((a, b) => b.length - a.length);
    const ten = addChoices([], names.join(", "), listedRole);
    expect(ten).toHaveLength(MAX_CHOICES);
    expect(preferencesSchema.safeParse({ desired_roles: ten.join(", ") }).success).toBe(true);
  });
  it("knows when a place is abroad", () => {
    expect(wantsAbroad("Bengaluru, Dubai")).toBe(true);
    expect(wantsAbroad("Singapore")).toBe(true);
    expect(wantsAbroad("Bengaluru, Remote in India, Anywhere in India")).toBe(false);
  });
});

describe("pay", () => {
  it("writes every choice so matching can read it, and reads it back the same", () => {
    for (const [currency, { amounts, unit }] of Object.entries(PAY_CHOICES)) for (const from of amounts) for (const to of [0, ...amounts.filter((n) => n > from)]) {
      const choice = { currency, from, to, other: null };
      const text = payText(choice);
      expect(parsePay(text), text).toEqual({ currency, min: from * unit, max: (to || from) * unit, period: "year" });
      expect(readPay(text), text).toEqual(choice);
    }
  });
  it("shows earlier answers as choices, or as typed when they are not on the list", () => {
    expect(readPay("30-35 LPA")).toEqual({ currency: "INR", from: 30, to: 35, other: null });
    expect(readPay("32 LPA")).toEqual({ currency: "INR", from: 0, to: 0, other: "32 LPA" });
    expect(readPay("₹2.5 lakh per month").other).toBe("₹2.5 lakh per month");
    expect(readPay("negotiable").other).toBe("negotiable");
    expect(payText(readPay(""))).toBe("");
  });
  it("adds the chosen currency to a bare amount, and leaves other wording alone", () => {
    expect(payText({ currency: "USD", from: 0, to: 0, other: "135K" })).toBe("USD 135K");
    expect(payText({ currency: "USD", from: 0, to: 0, other: "AED 300K" })).toBe("AED 300K");
    expect(payText({ currency: "INR", from: 0, to: 0, other: "negotiable" })).toBe("negotiable");
  });
});

describe("a typed role", () => {
  it("is written the way the list writes its roles", () => {
    expect(tidyRole("growth accelerator manager")).toBe("Growth accelerator manager");
    expect(tidyRole("HEAD OF PARTNERSHIPS")).toBe("Head of partnerships");
    expect(tidyRole("vp sales")).toBe("VP sales");
    expect(tidyRole("hr ops lead")).toBe("HR ops lead");
    expect(tidyRole("  - saas   devops Engineer.  ")).toBe("SaaS DevOps engineer");
    expect(tidyRole("fp&a lead, apac")).toBe("FP&A lead, APAC");
  });
  it("takes the listed name when there is one, and is added once whatever its case", () => {
    expect(roleName("coo")).toBe("Chief operating officer");
    expect(roleName("senior PRODUCT manager")).toBe("Senior product manager");
    expect(addChoices(["Growth accelerator manager"], "GROWTH accelerator  manager, board member", roleName)).toEqual(["Growth accelerator manager", "Board member"]);
  });
});
