import { describe, expect, it } from "vitest";
import { normaliseJoinSource, readJoinCookie } from "@/lib/beta";
import { hostedLimits } from "@/lib/services/hunt";

describe("beta join links", () => {
  it("keeps only safe characters of a group name", () => {
    expect(normaliseJoinSource(" PM-Jobs_Bengaluru! ")).toBe("pm-jobsbengaluru");
    expect(normaliseJoinSource("x".repeat(80))).toHaveLength(60);
    expect(normaliseJoinSource(undefined)).toBe("");
    expect(readJoinCookie("<script>")).toBe("script");
    expect(readJoinCookie(undefined)).toBe("");
  });
});

describe("beta credits", () => {
  it("raise the monthly applications by the bonus and the calls by 4 for each", () => {
    expect(hostedLimits()).toEqual({ runs: 5, calls: 20 });
    expect(hostedLimits(5)).toEqual({ runs: 10, calls: 40 });
    expect(hostedLimits(10)).toEqual({ runs: 15, calls: 60 });
  });
});

describe("the candidate's allowance with beta credits", () => {
  it("shows 5 + bonus runs, and none left once the raised call limit is used", async () => {
    const { getHostedQuota } = await import("@/lib/services/hunt");
    const now = new Date("2026-12-16T10:00:00Z");
    const ctx = (row: Record<string, unknown>) => ({
      userId: "u",
      // Not an Insider: their table has no row for this candidate.
      supabase: { from: (t: string) => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: t === "insiders" ? null : row, error: null }) }) }) }) },
    }) as unknown as Parameters<typeof getHostedQuota>[0];
    const base = { hosted_ai_used: 2, hosted_ai_calls: 3, hosted_ai_period_start: "2026-12-01T00:00:00Z", hosted_ai_agreed_at: "2026-12-02T00:00:00Z" };
    expect(await getHostedQuota(ctx({ ...base, hosted_ai_bonus: 0 }), now)).toMatchObject({ cap: 5, remaining: 3 });
    expect(await getHostedQuota(ctx({ ...base, hosted_ai_bonus: 5 }), now)).toMatchObject({ cap: 10, remaining: 8 });
    expect(await getHostedQuota(ctx({ ...base, hosted_ai_calls: 39, hosted_ai_bonus: 5 }), now)).toMatchObject({ cap: 10, remaining: 8 });
    expect(await getHostedQuota(ctx({ ...base, hosted_ai_calls: 40, hosted_ai_bonus: 5 }), now)).toMatchObject({ cap: 10, remaining: 0 });
  });
});
