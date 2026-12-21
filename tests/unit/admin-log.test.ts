import { describe, expect, it } from "vitest";
import { cvBuildLine, describeLog, runsUsed, type LogRow } from "@/lib/admin-log";
import { listedRoleWith } from "@/lib/preference-values";
import { splitBank, type BankRow } from "@/lib/services/role-bank";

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

describe("role title bank", () => {
  it("logs reviews with the title", () => {
    expect(describeLog(row("role_approve", null, { detail: "AI prompt engineer" }))).toBe('Approved the role title "AI prompt engineer"');
    expect(describeLog(row("role_reject", null, { detail: "lol" }))).toBe('Rejected the role title "lol"');
  });
  it("finds approved titles in the picker by their words, after the role list", () => {
    const listed = listedRoleWith(["AI prompt engineer"]);
    expect(listed("ai  PROMPT engineer")).toBe("AI prompt engineer");
    expect(listed("CEO")).toBe("Chief executive officer");
    expect(listed("Growth hacker")).toBeUndefined();
    expect(listedRoleWith([])("CEO")).toBe("Chief executive officer");
  });
  it("shows /admin only titles off the role list, waiting or approved", () => {
    const r = (title: string, status: BankRow["status"], uses = 1): BankRow => ({ key: title.toLowerCase(), title, uses, status, approved_title: status === "approved" ? title : null, last_seen: "" });
    const out = splitBank([r("CEO", "pending", 9), r("Growth hacker", "pending", 3), r("Prompt engineer", "approved"), r("lol", "rejected")]);
    expect(out.pending.map((x) => x.title)).toEqual(["Growth hacker"]);
    expect(out.approved.map((x) => x.title)).toEqual(["Prompt engineer"]);
  });
});

describe("admin bin log wording", () => {
  const base = { at: "2026-12-17T00:00:00Z", amount: null, admin_email: "a@x.test", target_email: "s@x.test", target_name: "Spam Bot" };
  it("says what happened, with the reason while the account exists", () => {
    expect(describeLog({ ...base, action: "bin", detail: "spam" })).toBe('Moved Spam Bot to the bin ("spam")');
    expect(describeLog({ ...base, action: "bin", detail: null })).toBe("Moved Spam Bot to the bin");
    expect(describeLog({ ...base, action: "restore" })).toBe("Restored Spam Bot from the bin");
  });
  it("keeps no name once an account is deleted", () => {
    expect(describeLog({ ...base, target_email: null, target_name: null, action: "purge" })).toBe("Deleted a binned account for good");
    expect(describeLog({ ...base, target_email: null, target_name: null, action: "bin", detail: null })).toBe("Moved a deleted account to the bin");
  });
});

describe("free CV builds line on /admin", () => {
  it("shows 0 of 1 for a new account", () => {
    expect(cvBuildLine(0, 0).text).toBe("0 of 1 used");
  });
  it("counts extra builds given on /admin", () => {
    expect(cvBuildLine(1, 1)).toEqual({ used: 1, allowed: 2, bonus: 1, text: "1 of 2 used" });
  });
  it("never shows NaN when the database leaves a count out", () => {
    for (const [u, b] of [[undefined, undefined], [null, null], ["", "x"], [NaN, Infinity]] as const) {
      const line = cvBuildLine(u, b);
      expect(line.text).toBe("0 of 1 used");
      expect(line.text).not.toContain("NaN");
    }
  });
  it("reads counts that arrive as text", () => {
    expect(cvBuildLine("2", "3").text).toBe("2 of 4 used");
    expect(runsUsed("4")).toBe(4);
    expect(runsUsed(undefined)).toBe(0);
  });
});

describe("test account changes in the log", () => {
  it("say which way the account was marked", async () => {
    const { describeLog: d } = await import("@/lib/admin-log");
    const base = { at: "", amount: null, admin_email: null, target_email: "a@x.test", target_name: "Asha" };
    expect(d({ ...base, action: "test_flag", detail: "test" })).toBe("Marked Asha as a test account");
    expect(d({ ...base, action: "test_flag", detail: "real" })).toBe("Marked Asha as a real account");
  });
});
