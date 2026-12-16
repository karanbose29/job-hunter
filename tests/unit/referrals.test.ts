import { describe, expect, it } from "vitest";
import { gapsIn } from "@/lib/prep/drafts";
import { emptyProfile } from "@/lib/profile";
import {
  buildReferralAsk, companyFromEmail, companyKey, employerKey, groupTargets, knownThere, linkedinKey, matchPaths, parseContactsFile, parseCsv,
  planImport, roleIdFrom, settleInferred, warmPaths, askCounts, type AskState, type CompanyPath, type ExistingContact, type GraphContact, type ImportRow, type TargetRole,
} from "@/lib/services/referrals";

const PREAMBLE = `Notes:
"When exporting your connection data, you may notice that some of the email addresses are missing. You will only see email addresses for connections who have allowed it, see ""settings""."

`;
const OLD = `${PREAMBLE}First Name,Last Name,URL,Email Address,Company,Position,Connected On
Priya,Nair,https://www.linkedin.com/in/priya-nair,priya@razorpay.com,Razorpay Software Pvt. Ltd.,"Director, Product",12 Nov 2024
Rahul,Mehta,https://www.linkedin.com/in/rahulm,,Swiggy,Engineer,01 Jan 2023
,,,,,,
`;
const NEW = `${PREAMBLE}First Name,Last Name,URL,Connected On
Priya,Nair,https://www.linkedin.com/in/priya-nair,12 Nov 2024
Rahul,Mehta,https://www.linkedin.com/in/rahulm,01 Jan 2023
`;

describe("LinkedIn Connections.csv", () => {
  it("reads the full export, under its notes", () => {
    const f = parseContactsFile("Connections.csv", OLD);
    expect(f).toMatchObject({ source: "linkedin_csv", noCompanyColumn: false, unnamed: 0 });
    expect(f.rows).toEqual([
      { name: "Priya Nair", company: "Razorpay Software Pvt. Ltd.", title: "Director, Product", email: "priya@razorpay.com", profile_url: "https://www.linkedin.com/in/priya-nair" },
      { name: "Rahul Mehta", company: "Swiggy", title: "Engineer", email: "", profile_url: "https://www.linkedin.com/in/rahulm" },
    ]);
  });

  it("reads the export without company, position and email, and says so", () => {
    const f = parseContactsFile("Connections.csv", NEW);
    expect(f.noCompanyColumn).toBe(true);
    expect(f.rows.map((r) => [r.name, r.company, r.title, r.email])).toEqual([["Priya Nair", "", "", ""], ["Rahul Mehta", "", "", ""]]);
    expect(f.rows[0].profile_url).toBe("https://www.linkedin.com/in/priya-nair");
  });

  it("does not depend on the notes, the case of the column names, or line endings", () => {
    const f = parseContactsFile("c.csv", "﻿first name,LAST NAME,Url,email address,COMPANY,position\r\nAsha,Rao,http://in.linkedin.com/in/asha,,Acme,PM\r\n");
    expect(f.rows).toEqual([{ name: "Asha Rao", company: "Acme", title: "PM", email: "", profile_url: "https://in.linkedin.com/in/asha" }]);
  });

  it("refuses other files with words that help", () => {
    expect(() => parseContactsFile("x.csv", "a,b\n1,2\n")).toThrow(/Connections\.csv/);
    expect(() => parseContactsFile("Basic_LinkedInDataExport.zip", "PK")).toThrow(/Open it and choose/);
    expect(() => parseContactsFile("c.csv", "First Name,Last Name,URL\n")).toThrow(/no people/);
  });

  it("keeps commas, doubled quotes and line breaks inside quotes", () => {
    expect(parseCsv('a,"b, ""c""\nd",e\n\n1,2,3')).toEqual([["a", 'b, "c"\nd', "e"], [""], ["1", "2", "3"]]);
  });
});

describe("vCard and Google Contacts", () => {
  const card = (...lines: string[]) => ["BEGIN:VCARD", "VERSION:3.0", ...lines, "END:VCARD"].join("\r\n");

  it("takes the company from a work address when none is stated, never from webmail", () => {
    const f = parseContactsFile("contacts.vcf", [
      card("FN:Priya Nair", "ORG:Razorpay\\, India;Payments", "TITLE:Director", "item1.EMAIL;type=INTERNET:priya@gmail.com"),
      card("FN:Asha Rao", "EMAIL;TYPE=HOME:asha@gmail.com", "EMAIL;TYPE=WORK:asha@swiggy.in"),
      card("N:Mehta;Rahul;;;", "EMAIL:rahul@yahoo.co.in"),
      card("FN:Meera", "EMAIL:meera@outlook.com", "TEL:+91 90000 00000"),
      card("FN:City Taxi", "ORG:City Taxi"),
    ].join("\r\n"));
    expect(f).toMatchObject({ source: "vcf", unnamed: 1 });
    expect(f.rows).toEqual([
      { name: "Priya Nair", company: "Razorpay, India", title: "Director", email: "priya@gmail.com", profile_url: "" },
      { name: "Asha Rao", company: "Swiggy", title: "", email: "asha@gmail.com", profile_url: "", inferred: true },
      { name: "Rahul Mehta", company: "", title: "", email: "rahul@yahoo.co.in", profile_url: "" },
      { name: "Meera", company: "", title: "", email: "meera@outlook.com", profile_url: "" },
    ]);
  });

  it("reads folded lines and old quoted-printable names", () => {
    const f = parseContactsFile("c.vcf", `${card("FN:Priya N", " air")}\n${card("FN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:Ren=C3=A9=", "e Rao")}`);
    expect(f.rows.map((r) => r.name)).toEqual(["Priya Nair", "Renée Rao"]);
  });

  it("reads new and old Google CSV files", () => {
    const now = parseContactsFile("contacts.csv", "First Name,Middle Name,Last Name,Organization Name,Organization Title,E-mail 1 - Label,E-mail 1 - Value\nAsha,K,Rao,,,Work,asha@gmail.com ::: asha@phonepe.com\n");
    expect(now.source).toBe("google_contacts");
    expect(now.rows[0]).toMatchObject({ name: "Asha K Rao", company: "Phonepe", email: "asha@gmail.com", inferred: true });
    const old = parseContactsFile("contacts.csv", "Name,Given Name,Family Name,E-mail 1 - Value,Organization 1 - Name,Organization 1 - Title\nAsha Rao,Asha,Rao,,Acme,PM\n");
    expect(old.rows[0]).toMatchObject({ name: "Asha Rao", company: "Acme", title: "PM" });
  });

  it("finds the company in an address", () => {
    expect(companyFromEmail("a@in.tata-steel.co.in")).toBe("Tata Steel");
    expect(companyFromEmail("a@us.ibm.com")).toBe("IBM");
    for (const free of ["gmail.com", "yahoo.com", "yahoo.co.in", "outlook.com", "hotmail.co.uk", "icloud.com", "rediffmail.com", "proton.me", "alumni.iimb.ac.in"]) expect(companyFromEmail(`a@${free}`)).toBe("");
    expect(companyFromEmail("nonsense")).toBe("");
  });
});

describe("what an import would change", () => {
  const row = (r: Partial<ImportRow>): ImportRow => ({ name: "Priya Nair", company: "", title: "", email: "", profile_url: "", ...r });
  const has = (r: Partial<ExistingContact>): ExistingContact => ({ id: "1", ...row(r) });

  it("knows the same LinkedIn profile however the link is written, and fills blanks only", () => {
    const plan = planImport([has({ title: "Her own title", profile_url: "https://in.linkedin.com/in/Priya-Nair/" })],
      [row({ company: "Razorpay", title: "Director", profile_url: "https://www.linkedin.com/in/priya-nair" })]);
    expect(plan).toEqual({ add: [], fill: [{ id: "1", company: "Razorpay" }], unchanged: 0 });
  });

  it("otherwise goes by name and company", () => {
    const plan = planImport([has({ company: "Razorpay" })], [row({ name: "priya  nair", company: "Razorpay Pvt Ltd" }), row({ company: "Swiggy" }), row({ company: "Swiggy" })]);
    expect(plan.add.map((r) => r.company)).toEqual(["Swiggy"]);
    expect(plan).toMatchObject({ fill: [], unchanged: 2 });
  });

  it("never merges two people with one name and different profiles", () => {
    const rows = ["a", "b"].map((s) => row({ name: "Rahul Sharma", profile_url: `https://www.linkedin.com/in/${s}` }));
    expect(planImport([], rows).add).toHaveLength(2);
    expect(planImport([], [...rows, ...rows])).toMatchObject({ unchanged: 2 });
  });

  it("fills companies from an older export into people imported without one", () => {
    const before = parseContactsFile("new.csv", NEW).rows.map((r, i) => ({ id: String(i), ...r }));
    const plan = planImport(before, parseContactsFile("old.csv", OLD).rows);
    expect(plan.add).toEqual([]);
    expect(plan.fill.map((f) => f.company)).toEqual(["Razorpay Software Pvt. Ltd.", "Swiggy"]);
    expect(before[0].company).toBe(""); // the caller's list is left alone
  });
});

describe("ways in to matched companies", () => {
  const role = (company: string, title: string, rank = 3): TargetRole & { company: string } => ({ company, title, url: null, location: null, roleId: null, jobId: null, status: "Fits", rank });
  const person = (name: string, company: string, strength: 1 | 2 | 3 = 2): GraphContact => ({ id: name, name, company, strength, title: "", email: "", profile_url: "", how_we_know: "" });

  it("treats spellings of one employer as one", () => {
    expect(companyKey("Razorpay Software Pvt. Ltd.")).toBe("razorpay software");
    expect(companyKey("JPMorgan Chase & Co.")).toBe("jpmorgan chase");
    expect(companyKey("Limited")).toBe("limited");
    expect(employerKey("google india")).toBe("google");
    expect(employerKey("bank of india")).toBe("bank of india");
    expect(employerKey("air india")).toBe("air india");
    expect(linkedinKey("https://evil.example/linkedin.com/in/x")).toBeNull();
  });

  it("matches contacts to catalog companies, the warmest way in first", () => {
    const targets = groupTargets([role("PhonePe", "PM"), role("Google", "PM, Ads"), role("Google India Pvt Ltd", "PM, Maps", 0), role("Swiggy", "PM"), role("Razorpay", "PM")]);
    expect(targets).toHaveLength(4);
    const paths = matchPaths(targets, [person("Asha", "Google LLC", 1), person("Ravi", "swiggy limited", 2), person("Meera", "GOOGLE", 3), person("Tom", "Googleplex"), person("No one", ""), person("Zed", "PhonePe", 1)]);
    expect(paths.map((p) => [p.name, p.best, p.contacts.map((c) => c.name)])).toEqual([
      ["Google", 3, ["Meera", "Asha"]], ["Swiggy", 2, ["Ravi"]], ["PhonePe", 1, ["Zed"]], ["Razorpay", null, []],
    ]);
    expect(paths[0].roles.map((r) => r.title)).toEqual(["PM, Maps", "PM, Ads"]); // own applications first
  });

  it("spells a company worked out from an address as the matched one, and leaves stated ones alone", () => {
    const rows = [{ name: "A", company: "Tatasteel", title: "", email: "", profile_url: "", inferred: true }, { name: "B", company: "Tatasteel", title: "", email: "", profile_url: "" }];
    expect(settleInferred(rows, [{ name: "Tata Steel" }]).map((r) => r.company)).toEqual(["Tata Steel", "Tatasteel"]);
  });

  it("quotes a role number only from the employer's own link", () => {
    expect(roleIdFrom("https://boards.greenhouse.io/acme/jobs/4012345")).toBe("4012345");
    expect(roleIdFrom("https://acme.com/careers?gh_jid=4012345")).toBe("4012345");
    expect(roleIdFrom("https://jobs.lever.co/acme/12345678-fc30-46dd-b9d7-c88144712345")).toBeNull();
    expect(roleIdFrom("https://www.linkedin.com/jobs/view/4012345678")).toBeNull();
    expect(roleIdFrom(null)).toBeNull();
  });
});

describe("the referral request", () => {
  const profile = { ...emptyProfile(), full_name: "Karthik Iyer", phone: "+91 90000 00000", facts: [{ id: "F1", kind: "achievement" as const, text: "Cut checkout drop-off by 18%" }] };
  const role = { title: "Product Manager", company: "Razorpay", roleId: "4012345", url: "https://boards.greenhouse.io/razorpay/jobs/4012345" };

  it("names the role and how they know each other, and quotes the profile", () => {
    const d = buildReferralAsk({ name: "Dr. Priya Nair", how_we_know: "Worked together at Lumen", strength: 3 }, role, profile, "linkedin");
    expect(d.body).toContain("Hi Priya,");
    expect(d.body).toContain("We worked together at Lumen. I'm interested in the Product Manager role at Razorpay (job ID 4012345).");
    expect(d.body).toContain("Cut checkout drop-off by 18%.");
    expect(d.body).toContain(role.url);
    expect(d.fact_ids).toEqual(["F1"]);
    expect(gapsIn(d.body)).toEqual([]);
  });

  it("leaves gaps for what it was not told, and asks someone distant for less", () => {
    const d = buildReferralAsk({ name: "Asha", how_we_know: "", strength: 1 }, { ...role, roleId: null, url: null }, null, "email");
    expect(gapsIn(d.body)).toEqual(["[How you know each other, in a few words.]", "[One thing you have done that fits this role.]", "[your name]"]);
    expect(d.body).not.toMatch(/referring me|job ID/);
    expect(buildReferralAsk({ name: "Asha", how_we_know: "IIM batch", strength: 2 }, role, profile, "email").body).toContain("[How you know each other: IIM batch]");
  });
});

describe("who the candidate knows, beside a job", () => {
  it("names one person, counts several, and does not call a stranger a warm intro", () => {
    expect(knownThere("Acme", [])).toBeNull();
    expect(knownThere("Acme", [{ name: "Asha Rao", strength: 2 }])).toBe("Warm intro: Asha Rao");
    expect(knownThere("Acme", [{ name: "Asha Rao", strength: 1 }])).toBe("Contact there: Asha Rao");
    expect(knownThere(" Acme ", [{ name: "Asha Rao", strength: 3 }, { name: "Ravi", strength: 1 }])).toBe("2 contacts at Acme");
  });
});

describe("warm paths", () => {
  const person = (id: string, strength: 1 | 2 | 3): GraphContact => ({ id, name: id, title: "", company: "", email: "", profile_url: "", how_we_know: "", strength });
  const role = (title: string, jobId: string | null): TargetRole => ({ title, location: null, url: null, roleId: null, jobId, status: jobId ? "Saved" : "Fits", rank: 0 });
  const paths: CompanyPath[] = [
    { key: "a", name: "A", roles: [role("PM", "j1")], contacts: [person("Asha", 2)], best: 2 },
    { key: "b", name: "B", roles: [role("PM", "j2"), role("Lead", "j3")], contacts: [person("Bina", 3), person("Bea", 2)], best: 3 },
    { key: "c", name: "C", roles: [role("PM", null)], contacts: [], best: null },
  ];
  const asks: AskState[] = [
    { contactId: "Bina", jobId: "j2", status: "asked", on: "2026-12-12" },
    { contactId: "Bina", jobId: "j3", status: "agreed", on: "2026-12-14" },
    { contactId: "Asha", jobId: "j1", status: "not_asked", on: null },
    { contactId: "Asha", jobId: "j9", status: "referred", on: null },
  ];

  it("lists each person once, warmest first, then by roles, with their furthest request at that company", () => {
    const w = warmPaths(paths, asks);
    expect(w.map((x) => x.contact.id)).toEqual(["Bina", "Bea", "Asha"]);
    expect(w.map((x) => x.ask?.status ?? null)).toEqual(["agreed", null, null]);
  });

  it("counts companies where someone is known and requests by where they stand", () => {
    expect(askCounts(paths, asks)).toEqual({ companies: 2, waiting: 1, agreed: 2 });
  });
});
