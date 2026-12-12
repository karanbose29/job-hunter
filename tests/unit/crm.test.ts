import { describe, expect, it } from "vitest";
import { shortDate, todayInIndia } from "@/lib/dates";
import { mailtoHref } from "@/lib/prep/drafts";
import { taskGroup } from "@/lib/services/crm";

describe("B1 tasks and contacts", () => {
  it("groups open tasks by due date", () => {
    const today = "2026-12-12";
    expect(taskGroup(null, today)).toBe("undated");
    expect(taskGroup("2026-12-11", today)).toBe("overdue");
    expect(taskGroup("2026-12-12", today)).toBe("today");
    expect(taskGroup("2026-12-13", today)).toBe("week");
    expect(taskGroup("2026-12-19", today)).toBe("week");
    expect(taskGroup("2026-12-20", today)).toBe("later");
    expect(taskGroup("2027-01-02", "2026-12-28")).toBe("week");
  });

  it("uses the date in India, not UTC", () => {
    // 20:00 UTC on 11 Dec is 01:30 on 12 Dec in India.
    expect(todayInIndia(new Date("2026-12-11T20:00:00Z"))).toBe("2026-12-12");
    expect(todayInIndia(new Date("2026-12-11T18:00:00Z"))).toBe("2026-12-11");
    expect(shortDate("2026-12-05", "2026-12-12")).toBe("5 Dec");
    expect(shortDate("2027-01-05", "2026-12-12")).toBe("5 Jan 2027");
  });

  it("addresses a draft to a contact only when asked", () => {
    expect(mailtoHref("Hi", "Body")).toBe("mailto:?subject=Hi&body=Body");
    expect(mailtoHref("Hi", "Body", "priya.n@example.com")).toBe("mailto:priya.n@example.com?subject=Hi&body=Body");
    // A crafted address cannot add its own headers.
    expect(mailtoHref("Hi", "Body", "a@example.com?bcc=x@example.com")).toBe("mailto:a@example.com%3Fbcc%3Dx@example.com?subject=Hi&body=Body");
  });
});
