import { describe, expect, it } from "vitest";
import { adjustedMessage, parseAmount } from "@/lib/admin-credits";
import { describeLog } from "@/lib/admin-log";

describe("custom credit amounts", () => {
  it("reads whole numbers, with or without a sign, and treats blank as 0", () => {
    expect(parseAmount("8", 100)).toBe(8);
    expect(parseAmount("+15", 100)).toBe(15);
    expect(parseAmount(" -5 ", 100)).toBe(-5);
    expect(parseAmount("", 100)).toBe(0);
    expect(parseAmount(null, 100)).toBe(0);
  });
  it("refuses decimals, words and amounts past the limit", () => {
    for (const v of ["2.5", "ten", "1e2", "101", "-101", "--5"]) expect(parseAmount(v, 100)).toBeNull();
    expect(parseAmount("21", 20)).toBeNull();
    expect(parseAmount("-20", 20)).toBe(-20);
  });
  it("says what was given and what the person now has", () => {
    expect(adjustedMessage("Asha", { runs: 8, cv: 0 }, { runs: 8, cv: 0, bonus: 8, cv_bonus: 0 }))
      .toBe("Gave 8 Prepare runs to Asha. They now have 13 runs a month and 1 free CV build.");
    expect(adjustedMessage("Asha", { runs: 0, cv: 2 }, { runs: 0, cv: 2, bonus: 0, cv_bonus: 2 }))
      .toBe("Gave 2 free CV builds to Asha. They now have 5 runs a month and 3 free CV builds.");
    expect(adjustedMessage("Asha", { runs: -5, cv: 0 }, { runs: -5, cv: 0, bonus: 3, cv_bonus: 0 }))
      .toBe("Took back 5 Prepare runs from Asha. They now have 8 runs a month and 1 free CV build.");
  });
  it("joins two changes in one sentence", () => {
    expect(adjustedMessage("Asha", { runs: 8, cv: 2 }, { runs: 8, cv: 2, bonus: 8, cv_bonus: 2 }))
      .toBe("Gave 8 Prepare runs and 2 free CV builds to Asha. They now have 13 runs a month and 3 free CV builds.");
    expect(adjustedMessage("Asha", { runs: 8, cv: -1 }, { runs: 8, cv: -1, bonus: 8, cv_bonus: 0 }))
      .toBe("Gave 8 Prepare runs to Asha, and took back 1 free CV build from Asha. They now have 13 runs a month and 1 free CV build.");
  });
  it("says so when the floor of 0 or the limit meant less was given", () => {
    expect(adjustedMessage("Asha", { runs: -5, cv: 0 }, { runs: -2, cv: 0, bonus: 0, cv_bonus: 0 }))
      .toMatch(/^Took back 2 Prepare runs from Asha\..*less than you asked/);
    expect(adjustedMessage("Asha", { runs: 50, cv: 0 }, { runs: 10, cv: 0, bonus: 100, cv_bonus: 0 }))
      .toMatch(/^Gave 10 Prepare runs to Asha\. They now have 105 runs a month.*less than you asked/);
    expect(adjustedMessage("Asha", { runs: -5, cv: 0 }, { runs: 0, cv: 0, bonus: 0, cv_bonus: 0 })).toMatch(/^Nothing changed for Asha/);
  });
  it("shows the note in the change log", () => {
    const row = { at: "2026-12-17T00:00:00Z", admin_email: null, target_email: "a@x.test", target_name: "Asha" };
    expect(describeLog({ ...row, action: "bonus", amount: 8, detail: "WhatsApp group A" })).toBe('Gave 8 Prepare runs to Asha ("WhatsApp group A")');
    expect(describeLog({ ...row, action: "bonus", amount: -1, detail: null })).toBe("Took back 1 Prepare run from Asha");
  });
});
