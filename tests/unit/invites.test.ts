import { describe, expect, it } from "vitest";
import { bonusWords, groupSlug, inviteEmail, inviteSummary, normaliseInviteCode, parseCount, parseEmails, readInvites } from "@/lib/invites";
import { describeLog } from "@/lib/admin-log";

describe("parseEmails", () => {
  it("splits on lines, commas, spaces and semicolons, lower-cases and drops repeats", () => {
    expect(parseEmails("A@x.co, b@y.in\n<c@z.org>; a@X.co  not-email")).toEqual({ emails: ["a@x.co", "b@y.in", "c@z.org"], bad: ["not-email"], tooMany: false });
  });
  it("keeps 100 and says there were more", () => {
    const r = parseEmails(Array.from({ length: 101 }, (_, i) => `p${i}@x.co`).join("\n"));
    expect(r.emails).toHaveLength(100);
    expect(r.tooMany).toBe(true);
  });
  it("handles nothing", () => {
    expect(parseEmails(null)).toEqual({ emails: [], bad: [], tooMany: false });
  });
});

describe("codes and group names", () => {
  it("accepts only lower-case letters, digits and hyphens", () => {
    expect(normaliseInviteCode("Abc-12")).toBe("abc-12");
    expect(normaliseInviteCode("a b")).toBe("");
    expect(normaliseInviteCode("x".repeat(61))).toBe("");
    expect(normaliseInviteCode(undefined)).toBe("");
  });
  it("turns a typed group name into its link", () => {
    expect(groupSlug(" PM Jobs  Bengaluru! ")).toBe("pm-jobs-bengaluru");
    expect(groupSlug(42)).toBe("");
  });
});

describe("parseCount", () => {
  it("uses the default when empty and refuses anything outside the range", () => {
    expect(parseCount("", 20, 5)).toBe(5);
    expect(parseCount("0", 20, 5)).toBe(0);
    expect(parseCount("21", 20, 5)).toBeNull();
    expect(parseCount("-1", 20, 5)).toBeNull();
    expect(parseCount("2.5", 20, 5)).toBeNull();
    expect(parseCount("0", 1000, 50, 1)).toBeNull();
  });
});

describe("inviteEmail", () => {
  const mail = inviteEmail({ url: "https://job-hunter.tech/invite/abc", runs: 5, cv: 1, expires: new Date("2027-01-16T10:00:00Z") });
  it("has the link, the bonus, the end date and what happens to the address", () => {
    expect(mail.subject).toBe("Your invite to the Job Hunter beta");
    for (const part of ["https://job-hunter.tech/invite/abc", "5 extra Prepare runs and 1 extra CV build", "16 January 2027", "delete it within 30 days"]) {
      expect(mail.text).toContain(part);
      expect(mail.html).toContain(part);
    }
  });
  it("uses no em dashes", () => {
    expect(mail.text + mail.html).not.toMatch(/—/);
  });
  it("leaves the bonus line out when there is none", () => {
    expect(inviteEmail({ url: "u", runs: 0, cv: 0, expires: new Date() }).text).not.toContain("Your invite adds");
  });
  it("escapes the link in HTML", () => {
    expect(inviteEmail({ url: 'https://x/"><b>', runs: 1, cv: 0, expires: new Date() }).html).not.toContain('"><b>');
  });
});

describe("bonusWords and inviteSummary", () => {
  it("says the bonus in words", () => {
    expect(bonusWords(1, 0)).toBe("1 extra Prepare run");
    expect(bonusWords(0, 2)).toBe("2 extra CV builds");
    expect(bonusWords(0, 0)).toBe("");
  });
  it("counts each outcome", () => {
    expect(inviteSummary([
      { email: "a", status: "sent" }, { email: "b", status: "sent" }, { email: "c", status: "has_account" }, { email: "d", status: "failed" },
    ], 1)).toBe("Sent 2 invites. 1 email failed to send. Copy the link below or try again later. Skipped 1 address that already has an account. Skipped 1 entry that is not an email address.");
    expect(inviteSummary([{ email: "a", status: "not_sent" }])).toMatch(/^Made 1 invite but could not email it: email is not set up/);
    expect(inviteSummary([])).toBe("No invites made.");
  });
});

describe("readInvites", () => {
  it("drops malformed rows and unknown states", () => {
    const r = readInvites({ groups: [{ id: "g", code: "x" }, null, { code: "no-id" }], personal: [{ id: "p", state: "pending" }, { id: "q", state: "weird" }] });
    expect(r.groups.map((g) => g.id)).toEqual(["g"]);
    expect(r.personal.map((p) => p.id)).toEqual(["p"]);
    expect(readInvites(null)).toEqual({ groups: [], personal: [] });
  });
});

describe("change log lines", () => {
  const row = { at: "", admin_email: null, target_email: null, target_name: null };
  it("describes invites, group links and revokes", () => {
    expect(describeLog({ ...row, action: "invites", amount: 3, detail: "wave-3 5 1" })).toBe('Made 3 invites with 5 extra runs and 1 extra CV build for group "wave-3"');
    expect(describeLog({ ...row, action: "invites", amount: 1, detail: " 0 0" })).toBe("Made 1 invite");
    expect(describeLog({ ...row, action: "group_link", amount: 50, detail: "pm 5 1 on" })).toBe('Saved the group link "pm": 5 extra runs, 1 extra CV build, up to 50 people');
    expect(describeLog({ ...row, action: "group_link", amount: 50, detail: "pm 5 1 off" })).toBe('Turned off the group link "pm"');
    expect(describeLog({ ...row, action: "invite_revoke", amount: null })).toBe("Revoked an invite");
  });
});
