import { describe, expect, it } from "vitest";
import { describeLog, type LogRow } from "@/lib/admin-log";

const row = (action: string, amount: number | null, target: Partial<LogRow> = {}): LogRow =>
  ({ at: "2026-12-16T10:00:00Z", action, amount, admin_email: "boss@example.test", target_email: "asha@example.test", target_name: null, ...target });

describe("admin change log", () => {
  it("says each change in plain words, by name where there is one", () => {
    expect(describeLog(row("bonus", 5, { target_name: "Asha Example" }))).toBe("Gave 5 Prepare runs to Asha Example");
    expect(describeLog(row("bonus", -5))).toBe("Took back 5 Prepare runs from asha@example.test");
    expect(describeLog(row("cv_bonus", 1))).toBe("Gave 1 free CV build to asha@example.test");
    expect(describeLog(row("cv_bonus", -1))).toBe("Took back 1 free CV build from asha@example.test");
    expect(describeLog(row("pause", null, { target_email: null }))).toBe("Paused Job Hunter's AI for everyone");
    expect(describeLog(row("resume", null, { target_email: null }))).toBe("Turned Job Hunter's AI back on");
  });
  it("names a deleted account as such", () => {
    expect(describeLog(row("bonus", 5, { target_email: null }))).toBe("Gave 5 Prepare runs to a deleted account");
  });
});
