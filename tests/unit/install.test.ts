import { describe, expect, it } from "vitest";
import { closedRecently, iphoneCanAdd } from "@/lib/install";

describe("install bar", () => {
  it("stays closed for 14 days", () => {
    const now = 1_800_000_000_000, day = 86_400_000;
    expect(closedRecently(null, now)).toBe(false);
    expect(closedRecently("nonsense", now)).toBe(false);
    expect(closedRecently(String(now - 13 * day), now)).toBe(true);
    expect(closedRecently(String(now - 14 * day), now)).toBe(false);
    expect(closedRecently(String(now + day), now)).toBe(false);
  });
  it("shows iPhone steps only in browsers that can add to the Home Screen", () => {
    const safari = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
    expect(iphoneCanAdd(safari)).toBe(true);
    expect(iphoneCanAdd(`${safari} [LinkedInApp]/9.30`)).toBe(false);
    expect(iphoneCanAdd(safari.replace(" Safari/604.1", ""))).toBe(false); // a web view in another app
    expect(iphoneCanAdd("Mozilla/5.0 (Linux; Android 15) Chrome/140 Mobile Safari/537.36")).toBe(false);
  });
});
