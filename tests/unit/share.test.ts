import { describe, expect, it } from "vitest";
import { afterSignIn, isPlace, isUnnamed, nameLater, readShared, UNNAMED_COMPANY } from "@/lib/share";

// Synthetic share wordings in the shapes apps commonly use; no real postings.
describe("Share to Job Hunter: reading what was shared", () => {
  it("reads 'job at Company: Title' with a link in the text", () => {
    expect(readShared({ text: "Check out this job at Acme Pay: Senior Product Manager\nhttps://www.example.com/jobs/view/123?ref=share" })).toMatchObject({
      title: "Senior Product Manager", company: "Acme Pay", source_url: "https://www.example.com/jobs/view/123?ref=share", description: "",
    });
  });

  it("reads 'Title job at Company in City' and 'Company is hiring a Title'", () => {
    expect(readShared({ text: "Product Manager job at Acme Pay in Bengaluru https://example.com/j/1" })).toMatchObject({ title: "Product Manager", company: "Acme Pay" });
    expect(readShared({ text: "Acme Pay is hiring a Program Manager https://example.com/j/2" })).toMatchObject({ title: "Program Manager", company: "Acme Pay" });
    expect(readShared({ title: "Data Analyst - Acme Pay - Pune", url: "https://example.com/j/3" })).toMatchObject({ title: "Data Analyst", company: "Acme Pay", source_url: "https://example.com/j/3" });
  });

  it("prefers the url field, and drops a trailing source name", () => {
    expect(readShared({ title: "Product Manager at Acme Pay on LinkedIn", text: "see https://example.com/other", url: "https://example.com/right" }))
      .toMatchObject({ title: "Product Manager", company: "Acme Pay", source_url: "https://example.com/right", description: "" });
  });

  it("leaves the company blank when it cannot be told, and ignores unsafe links", () => {
    expect(readShared({ text: "Great role for you https://user:pw@example.com/x" })).toMatchObject({ title: "Great role for you", company: "", source_url: "", description: "" });
    expect(readShared({ text: "javascript:alert(1)" }).source_url).toBe("");
    expect(readShared({})).toMatchObject({ title: "", company: "", source_url: "", description: "" });
  });

  it("keeps a long selection as the description and names the job from the page title", () => {
    const text = "Responsibilities - own the roadmap\n" + "Work with design at Example Corp and engineering. ".repeat(8);
    expect(readShared({ title: "(3) Product Manager | Acme Pay | LinkedIn", text, url: "https://example.com/j/4" }))
      .toMatchObject({ title: "Product Manager", company: "Acme Pay", source_url: "https://example.com/j/4", description: text.trim() });
    // A short selection still helps name the job, and with no title a long text is all there is to go on.
    expect(readShared({ title: "Careers", text: "Data Analyst at Acme Pay" })).toMatchObject({ title: "Data Analyst", company: "Acme Pay", description: "" });
    expect(readShared({ text: "Data Analyst at Acme Pay\n" + "x ".repeat(200) })).toMatchObject({ title: "Data Analyst", description: "" });
    expect(readShared({ title: "Job Application for Data Analyst at Acme Pay" })).toMatchObject({ title: "Data Analyst", company: "Acme Pay" });
  });

  it("returns to the share page only, after signing in", () => {
    expect(afterSignIn("/share?text=hi&url=https%3A%2F%2Fexample.com")).toBe("/share?text=hi&url=https%3A%2F%2Fexample.com");
    expect(afterSignIn("/share")).toBe("/share");
    expect(afterSignIn("/share?url=https://example.com/j/1")).toBe("/share?url=https://example.com/j/1");
    for (const bad of ["https://evil.example/share", "//evil.example", "/share/../account", "/sharex", "/track", "\\share", "/share?x=1\nLocation: evil", 5, null]) {
      expect(afterSignIn(bad)).toBeNull();
    }
  });
});

describe("tab titles of job sites", () => {
  const job = (title: string, url = "https://www.example.com/jobs/1") => readShared({ title, url });
  it("reads LinkedIn's 'Company hiring Title in City', never taking the site as the company", () => {
    expect(job("Acme Pay hiring Senior Product Manager in Bengaluru, Karnataka, India | LinkedIn", "https://www.linkedin.com/jobs/view/4012345/"))
      .toMatchObject({ title: "Senior Product Manager", company: "Acme Pay", location: "Bengaluru, Karnataka", notAJob: null });
    expect(job("(3) Senior Product Manager | Acme Pay | LinkedIn", "https://www.linkedin.com/jobs/search/?currentJobId=4012345"))
      .toMatchObject({ title: "Senior Product Manager", company: "Acme Pay", notAJob: null });
    // "hiring" in a title elsewhere is part of the title.
    expect(job("Senior Hiring Manager at Acme Pay")).toMatchObject({ title: "Senior Hiring Manager", company: "Acme Pay" });
  });
  it("reads Naukri's 'Title - Company - experience - City'", () => {
    expect(job("Senior Product Manager - Acme Pay - 5 to 8 years of experience - Bengaluru | Naukri.com", "https://www.naukri.com/job-listings-senior-product-manager-acme-pay-bengaluru-5-to-8-years-121225000123"))
      .toMatchObject({ title: "Senior Product Manager", company: "Acme Pay", location: "Bengaluru", notAJob: null });
    expect(job("Data Analyst - Kite Labs - 2-4 Yrs - Pune, Mumbai - Naukri.com")).toMatchObject({ title: "Data Analyst", company: "Kite Labs", location: "Pune, Mumbai" });
  });
  it("reads a Naukri title with no company: the city is the location, not the employer", () => {
    expect(job("Chief Revenue Officer - Delhi / NCR,Mumbai (All Areas) - 15 to 25 years - Naukri.com", "https://www.naukri.com/job-listings-chief-revenue-officer-delhi-ncr-mumbai-15-to-25-years-151225000002"))
      .toMatchObject({ title: "Chief Revenue Officer", company: "", location: "Delhi / NCR,Mumbai (All Areas)" });
    expect(job("Head of Sales - Remote - 8 to 12 years - Naukri.com")).toMatchObject({ company: "", location: "Remote" });
    expect(isPlace("Delhi / NCR, Mumbai (All Areas)")).toBe(true);
    expect(isPlace("Delhivery")).toBe(false);
  });

  it("prefers the company and place our extension read from the page's listing data", () => {
    expect(readShared({ title: "Chief Revenue Officer - Delhi / NCR - 15 to 25 years - Naukri.com", text: "", url: "https://www.naukri.com/job-listings-x-151225000003", company: "Orbit Retail", place: "New Delhi, Mumbai" }))
      .toMatchObject({ title: "Chief Revenue Officer", company: "Orbit Retail", location: "New Delhi, Mumbai" });
  });

  it("says when the link is a part of LinkedIn or Naukri that is not one job", () => {
    expect(job("Inbox | Naukri.com", "https://www.naukri.com/mnjuser/inbox")).toMatchObject({ title: "", company: "", notAJob: "Naukri" });
    expect(job("", "https://www.naukri.com/mnjuser/inbox")).toMatchObject({ notAJob: "Naukri" });
    expect(job("Feed | LinkedIn", "https://www.linkedin.com/feed/")).toMatchObject({ title: "", notAJob: "LinkedIn" });
    expect(job("Careers | Acme Pay", "https://careers.example.com/")).toMatchObject({ notAJob: null });
  });
  it("never takes a site's name alone as a title", () => {
    expect(job("LinkedIn")).toMatchObject({ title: "", company: "" });
  });
});

describe("a shared link with no words", () => {
  it("reads the title and company from a LinkedIn link that names them, and nothing from one that is only a number", () => {
    expect(readShared({ url: "https://www.linkedin.com/jobs/view/head-of-product-innovation-at-acme-pay-health-4123456789/?trk=app" }))
      .toMatchObject({ title: "Head of Product Innovation", company: "Acme Pay Health" });
    expect(readShared({ text: "https://www.linkedin.com/jobs/view/senior-product-manager-ii-at-northwind-4123456789" }))
      .toMatchObject({ title: "Senior Product Manager II", company: "Northwind" });
    expect(readShared({ text: "https://www.linkedin.com/jobs/view/4123456789/" })).toMatchObject({ title: "", company: "", source_url: "https://www.linkedin.com/jobs/view/4123456789/" });
    // Words that came with the link still win, and other sites' links are not guessed from.
    expect(readShared({ text: "Check out this job at Northwind: Data Analyst https://www.linkedin.com/jobs/view/product-manager-at-acme-4123456789" }))
      .toMatchObject({ title: "Data Analyst", company: "Northwind" });
    expect(readShared({ url: "https://example.com/jobs/view/product-manager-at-acme-4123456789" })).toMatchObject({ title: "", company: "" });
  });
});

describe("LinkedIn's 'at Company — City | LinkedIn Jobs' title, and saving a bare link to name later", () => {
  it("puts the city in Location, not in Company", () => {
    expect(readShared({ title: "Head of Procurement, Zone India at Acme Health — Bengaluru, Karnataka, India | LinkedIn Jobs", url: "https://www.linkedin.com/jobs/view/4123456789/" }))
      .toMatchObject({ title: "Head of Procurement, Zone India", company: "Acme Health", location: "Bengaluru, Karnataka" });
    // A dash part that is not a place stays with the company.
    expect(readShared({ title: "Data Analyst at Acme — Payments | LinkedIn Jobs" })).toMatchObject({ title: "Data Analyst", company: "Acme — Payments" });
  });

  it("names a bare link by its site and job number until the candidate names it", () => {
    expect(nameLater("https://www.linkedin.com/jobs/view/4499149221/")).toEqual({ title: "LinkedIn job 4499149221", company: UNNAMED_COMPANY });
    expect(nameLater("https://www.linkedin.com/jobs/collections/recommended/?currentJobId=4499149221")).toEqual({ title: "LinkedIn job 4499149221", company: UNNAMED_COMPANY });
    expect(nameLater("https://careers.example.com/roles/abc")).toEqual({ title: "Job from careers.example.com", company: UNNAMED_COMPANY });
    expect(nameLater("not a link")).toBeNull();
    expect(isUnnamed(UNNAMED_COMPANY)).toBe(true);
  });
});
