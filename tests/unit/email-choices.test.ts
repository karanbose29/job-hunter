import { describe, expect, it } from "vitest";
import { marketingFooter, marketingLinks, mayEmail } from "@/lib/services/email-choices";

const T = "0b6f3c1e-8f4a-4c1d-9a51-2f6a7b8c9d0e";

describe("update and offer emails", () => {
  it("each kind follows its own choice", () => {
    expect(mayEmail({ updates: true, offers: false }, "update")).toBe(true);
    expect(mayEmail({ updates: true, offers: false }, "offer")).toBe(false);
    expect(mayEmail({ updates: false, offers: true }, "update")).toBe(false);
  });

  it("carry the footer link and the one-click address, and refuse a bad token", () => {
    expect(marketingLinks("https://job-hunter.tech/", T)).toEqual({
      unsubscribeUrl: `https://job-hunter.tech/unsubscribe/updates?t=${T}`,
      oneClickUrl: `https://job-hunter.tech/unsubscribe/updates/one-click?t=${T}`,
    });
    expect(() => marketingLinks("https://job-hunter.tech", "x\" onclick=")).toThrow();
    const f = marketingFooter(marketingLinks("https://job-hunter.tech", T).unsubscribeUrl);
    expect(f.text).toContain(`/unsubscribe/updates?t=${T}`);
    expect(f.html).toContain("Account emails and alerts you turned on still arrive.");
  });
});
