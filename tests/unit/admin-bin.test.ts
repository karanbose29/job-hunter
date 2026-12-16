import { describe, expect, it } from "vitest";
import { daysLeft, dueForPurge, type BinRow } from "@/lib/services/admin-bin";

const NOW = Date.parse("2026-12-17T10:00:00Z");
const DAY = 86_400_000;
const row = (purgeInMs: number, purging: string | null = null): BinRow => ({
  user_id: String(purgeInMs), email: "a@example.test", name: null, reason: null, binned_at: new Date(NOW).toISOString(),
  purge_after: new Date(NOW + purgeInMs).toISOString(), purging_at: purging, binned_by_email: null,
});

describe("admin bin days", () => {
  it("counts whole days left, rounding up", () => {
    expect(daysLeft(row(30 * DAY).purge_after, NOW)).toBe(30);
    expect(daysLeft(row(29 * DAY + 1).purge_after, NOW)).toBe(30);
    expect(daysLeft(row(1).purge_after, NOW)).toBe(1);
    expect(daysLeft(row(0).purge_after, NOW)).toBe(0);
    expect(daysLeft(row(-DAY).purge_after, NOW)).toBe(0);
    expect(daysLeft("not a date", NOW)).toBe(0);
  });
  it("is due once 30 days are up or a deletion stopped part way, and not at day 29", () => {
    const rows = [row(DAY), row(-1), row(5 * DAY, new Date(NOW).toISOString())];
    expect(dueForPurge(rows, NOW).map((r) => r.user_id)).toEqual([String(-1), String(5 * DAY)]);
  });
});
