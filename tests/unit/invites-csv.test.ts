import { describe, expect, it, vi } from "vitest";
import { firstNameOf, invitees, parseCsv } from "@/lib/invites-csv";
import { inviteEmail, inviteSummary, parseNames } from "@/lib/invites";

vi.mock("server-only", () => ({}));

describe("parseCsv", () => {
  it("reads quotes, doubled quotes, commas inside quotes and any line ending", () => {
    expect(parseCsv('a,"b, c","say ""hi"""\r\n1,2,3\n')).toEqual([["a", "b, c", 'say "hi"'], ["1", "2", "3"]]);
  });
  it("finds semicolons and tabs, and drops a byte-order mark", () => {
    expect(parseCsv("﻿Name;Email\nAna;a@x.co")).toEqual([["Name", "Email"], ["Ana", "a@x.co"]]);
    expect(parseCsv("Name\tEmail\nAna\ta@x.co")).toEqual([["Name", "Email"], ["Ana", "a@x.co"]]);
  });
});

describe("invitees", () => {
  it("reads a LinkedIn connections export, with its notes above the header", () => {
    const csv = [
      "Notes:", '"When exporting your connection data, you may notice that some of the email addresses are missing."', "",
      "First Name,Last Name,URL,Email Address,Company,Position,Connected On",
      "Ana,Rao,https://www.linkedin.com/in/ana,Ana@Example.com,Acme,PM,01 Dec 2026",
      "Ravi,K,https://www.linkedin.com/in/ravi,,Globex,Lead,02 Dec 2026",
      "Sam,Lee,https://www.linkedin.com/in/sam,sam@example.com,Initech,VP,03 Dec 2026",
    ].join("\n");
    expect(invitees(parseCsv(csv))).toEqual({
      people: [{ email: "ana@example.com", firstName: "Ana" }, { email: "sam@example.com", firstName: "Sam" }], skipped: 0, names: true,
    });
  });
  it("takes the first word of a full name, drops repeats, counts non-emails", () => {
    const r = invitees(parseCsv("Full name,E-mail 1 - Value\nPriya Sharma,p@x.in\nPriya S,P@x.in\nBob,not an email\n,b@x.in"));
    expect(r).toEqual({ people: [{ email: "p@x.in", firstName: "Priya" }, { email: "b@x.in", firstName: "" }], skipped: 1, names: true });
  });
  it("works with no header and no names", () => {
    expect(invitees(parseCsv("a@x.co\nb@x.co"))).toEqual({ people: [{ email: "a@x.co", firstName: "" }, { email: "b@x.co", firstName: "" }], skipped: 0, names: false });
  });
  it("returns nothing for a file without emails", () => {
    expect(invitees(parseCsv("a,b\n1,2"))).toBeNull();
  });
  it("keeps every address, in file order, for batches of 100", () => {
    const r = invitees(parseCsv(["email", ...Array.from({ length: 250 }, (_, i) => `p${i}@x.co`)].join("\n")));
    expect(r?.people).toHaveLength(250);
    expect(r?.people[100].email).toBe("p100@x.co");
  });
});

describe("first names", () => {
  it("accepts names in any script and refuses anything else", () => {
    expect(firstNameOf(" José María ")).toBe("José");
    expect(firstNameOf("अनन्या")).toBe("अनन्या");
    expect(firstNameOf("<b>x</b>")).toBe("");
    expect(firstNameOf("123")).toBe("");
  });
  it("parseNames keeps only safe names, keyed by lower-case email", () => {
    expect(parseNames(JSON.stringify({ "A@x.co": "Ana", "b@x.co": "<script>", "c@x.co": 5 }))).toEqual({ "a@x.co": "Ana" });
    expect(parseNames("not json")).toEqual({});
    expect(parseNames("[1]")).toEqual({});
  });
});

describe("the greeting", () => {
  const base = { url: "https://job-hunter.tech/invite/abc", runs: 5, cv: 1, expires: new Date("2027-01-16T10:00:00Z") };
  it("starts with the first name, escaped in HTML, and says the name is kept too", () => {
    const m = inviteEmail({ ...base, firstName: "Ana" });
    expect(m.text.startsWith("Hi Ana,\n\nYou're invited")).toBe(true);
    expect(m.text).toContain("We keep your name and address only to send this invite and delete them within 30 days");
    expect(inviteEmail({ ...base, firstName: "O'Neil" }).html).toContain("Hi O&#39;Neil,");
  });
  it("has no greeting without a name", () => {
    expect(inviteEmail(base).text.startsWith("You're invited")).toBe(true);
  });
});

describe("the daily limit message", () => {
  it("names Resend's daily limit when that is why sending failed", () => {
    expect(inviteSummary([{ email: "a", status: "failed" }, { email: "b", status: "failed" }], 0, true))
      .toBe("2 emails not sent: Resend's free plan sends 100 emails a day, and today's are used. Copy the links below, or send again tomorrow (the same invites are reused).");
  });
});
