import { describe, expect, it } from "vitest";
import { normaliseInviteCode, normaliseJoinSource, readJoinCookie, writeJoinCookie } from "@/lib/beta";
import { approvedEmail } from "@/lib/beta-email";

describe("beta helpers", () => {
  it("normalises a typed invite code the way codes are stored", () => {
    expect(normaliseInviteCode("  friends-1 ")).toBe("FRIENDS-1");
    expect(normaliseInviteCode(null)).toBe("");
    expect(normaliseInviteCode("x".repeat(60))).toHaveLength(40);
  });

  it("keeps only safe characters of a group name", () => {
    expect(normaliseJoinSource(" PM-Jobs_Bengaluru! ")).toBe("pm-jobsbengaluru");
    expect(normaliseJoinSource("<script>")).toBe("script");
    expect(normaliseJoinSource(undefined)).toBe("");
  });

  it("reads back the join cookie it wrote, and ignores anything malformed", () => {
    expect(readJoinCookie(writeJoinCookie({ source: "pm-group", code: "FRIENDS" }))).toEqual({ source: "pm-group", code: "FRIENDS" });
    expect(readJoinCookie(JSON.stringify({ s: "Bad Name!", c: " lower " }))).toEqual({ source: "badname", code: "LOWER" });
    expect(readJoinCookie("not json")).toEqual({ source: "", code: "" });
    expect(readJoinCookie(undefined)).toEqual({ source: "", code: "" });
  });

  it("writes a 'you're in' email with a link to the app and no unsubscribe link", () => {
    const m = approvedEmail("a@example.test", "https://job-hunter.tech");
    expect(m.subject).toMatch(/you're in/i);
    expect(m.text).toContain("https://job-hunter.tech/dashboard");
    expect(m.html).toContain('href="https://job-hunter.tech/dashboard"');
    expect(m.oneClickUrl).toBeUndefined();
  });
});
