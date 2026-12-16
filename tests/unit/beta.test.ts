import { describe, expect, it } from "vitest";
import { normaliseInviteCode, refusedForInvite } from "@/lib/beta";

describe("beta invite helpers", () => {
  it("normalises a typed invite code the way codes are stored", () => {
    expect(normaliseInviteCode("  wave1-group ")).toBe("WAVE1-GROUP");
    expect(normaliseInviteCode("")).toBe("");
    expect(normaliseInviteCode(null)).toBe("");
    expect(normaliseInviteCode("x".repeat(60))).toHaveLength(40);
  });

  it("recognises only the invite check's own refusals", () => {
    expect(refusedForInvite("Job Hunter is invite-only for now. Create your account ...")).toBe(true);
    expect(refusedForInvite("That invite code is not valid")).toBe(true);
    expect(refusedForInvite("Unable to exchange external code")).toBe(false);
    expect(refusedForInvite(null)).toBe(false);
  });
});
