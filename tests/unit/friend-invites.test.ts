import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { inviteMessage, normaliseContactEmail, normaliseFriendCode, normaliseWhatsApp, showWhatsApp } from "@/lib/insiders";
import { extraRunsText, runsNum, suggestInsiders } from "@/lib/credits";
import { gaPath } from "@/lib/analytics";

describe("WhatsApp numbers", () => {
  it("accept an Indian mobile however it is typed, in international form", () => {
    for (const v of ["9876543210", "98765 43210", "098765-43210", "919876543210", "+91 98765 43210", "0091 98765 43210", "(+91) 98765.43210"]) {
      expect(normaliseWhatsApp(v), v).toBe("+919876543210");
    }
  });
  it("accept another country only with its + and code", () => {
    expect(normaliseWhatsApp("+44 7700 900123")).toBe("+447700900123");
    expect(normaliseWhatsApp("+1 (415) 555-0100")).toBe("+14155550100");
    // Without a +, a number is read as Indian, so a London landline is refused.
    expect(normaliseWhatsApp("020 7946 0018")).toBeNull();
  });
  it("refuse what cannot be a WhatsApp number", () => {
    for (const v of ["", "12345", "1234567890", "+91 12345 67890", "+0 1234 5678", "abc", "98765 4321x", "+9198765432101234", null, 42]) {
      expect(normaliseWhatsApp(v), String(v)).toBeNull();
    }
  });
  it("show an Indian number in two fives", () => {
    expect(showWhatsApp("+919876543210")).toBe("+91 98765 43210");
    expect(showWhatsApp("+447700900123")).toBe("+447700900123");
  });
});

describe("invite codes and contact emails", () => {
  it("keep only an 8-character code of letters and digits, in lower case", () => {
    expect(normaliseFriendCode(" AB12cd34 ")).toBe("ab12cd34");
    for (const v of ["ab12cd3", "ab12cd345", "ab12-d34", "", undefined]) expect(normaliseFriendCode(v)).toBe("");
  });
  it("lower-case a contact email and refuse anything else", () => {
    expect(normaliseContactEmail(" Me@Example.COM ")).toBe("me@example.com");
    for (const v of ["", "me", "me@", "@x.com", "a b@x.com", "x".repeat(250) + "@x.com"]) expect(normaliseContactEmail(v)).toBeNull();
  });
  it("put the link and the runs in the WhatsApp message", () => {
    expect(inviteMessage("https://job-hunter.tech/r/ab12cd34", 5)).toMatch(/both get 5 extra AI runs.*https:\/\/job-hunter\.tech\/r\/ab12cd34$/);
  });
  it("never send an invite code to Google Analytics", () => {
    expect(gaPath("/r/ab12cd34?x=1")).toBe("/r/[code]");
  });
});

describe("runs text", () => {
  it("adds top-up runs and an Insider's 10 after the month's runs", () => {
    expect(extraRunsText({ monthly: 3, extra: 0, insiderWaiting: 0 })).toBe("");
    expect(extraRunsText({ monthly: 0, extra: 10, insiderWaiting: 0 })).toBe(", plus 10 runs extra, kept until used");
    expect(extraRunsText({ monthly: 1, extra: 1, insiderWaiting: 0 })).toBe(", plus 1 run extra, kept until used");
    expect(extraRunsText({ monthly: 2, extra: 0, insiderWaiting: 10 })).toBe(", then your 10 runs as an Insider");
    expect(extraRunsText({ monthly: 0, extra: 4.75, insiderWaiting: 10 })).toBe(", plus 4.75 runs extra, kept until used and your 10 runs as an Insider");
    expect(runsNum(3)).toBe("3");
    expect(runsNum(4.75)).toBe("4.75");
  });
  it("suggests Insiders only to someone low on runs who never had the 10", () => {
    const base = { monthly: 1, extra: 0, insiderWaiting: 0, insider: false, insiderGiven: false };
    expect(suggestInsiders(base)).toBe(true);
    expect(suggestInsiders({ ...base, monthly: 2 })).toBe(false);
    expect(suggestInsiders({ ...base, extra: 5 })).toBe(false);
    expect(suggestInsiders({ ...base, insider: true })).toBe(false);
    expect(suggestInsiders({ ...base, insiderGiven: true })).toBe(false);
  });
});

describe("the allowance on Job Hunter's AI", async () => {
  const { hostedState } = await import("@/lib/services/hunt");
  const now = new Date("2026-12-20T10:00:00Z");
  const row = { hosted_ai_used: 5, hosted_ai_calls: 5, hosted_ai_period_start: "2026-12-01T00:00:00Z", hosted_ai_agreed_at: "2026-12-02T00:00:00Z", hosted_ai_agreed_providers: ["gemini"], hosted_ai_bonus: 0 };
  it("counts top-up runs (which arrive as text) after the month's runs", () => {
    expect(hostedState({ ...row, hosted_ai_extra: "7.25" }, false, "gemini", now)).toMatchObject({ monthly: 0, extra: 7.25, insiderWaiting: 0, remaining: 7.25, agreed: true });
  });
  it("counts an Insider's 10 until they are given, and never twice", () => {
    expect(hostedState({ ...row, hosted_ai_used: 3, hosted_ai_extra: 0 }, true, "gemini", now)).toMatchObject({ monthly: 2, insiderWaiting: 10, remaining: 12, insider: true, insiderGiven: false });
    expect(hostedState({ ...row, hosted_ai_extra: 0, insider_bonus_at: "2026-12-10T00:00:00Z" }, true, "gemini", now)).toMatchObject({ insiderWaiting: 0, remaining: 0, insiderGiven: true });
  });
  it("starts a new month with its own runs, keeping top-up runs", () => {
    expect(hostedState({ ...row, hosted_ai_period_start: "2026-11-01T00:00:00Z", hosted_ai_extra: 2 }, false, "gemini", now)).toMatchObject({ monthly: 5, extra: 2, remaining: 7 });
  });
});
