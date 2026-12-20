import { describe, expect, it } from "vitest";
import { afterSignIn, isPlace, isUnnamed, nameLater, readShared, shareKind, UNNAMED_COMPANY } from "@/lib/share";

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

describe("Naukri and iimjobs links, read from the link's own words (invented jobs, real link shapes)", () => {
  const naukri = (slug: string) => `https://www.naukri.com/job-listings-${slug}?utmcampaign=androidjd&utmsource=share&src=sharedjd`;
  it("splits a Naukri link into title, company and city", () => {
    expect(readShared({ url: naukri("group-chief-executive-officer-lotus-hr-services-mumbai-all-areas-15-to-24-years-161226000001") }))
      .toMatchObject({ title: "Group Chief Executive Officer", company: "Lotus HR Services", location: "Mumbai" });
    expect(readShared({ url: naukri("chief-information-officer-kestrel-consulting-services-hyderabad-20-to-30-years-111226000002") }))
      .toMatchObject({ title: "Chief Information Officer", company: "Kestrel Consulting Services", location: "Hyderabad" });
    // A country before the city belongs to the company's name.
    expect(readShared({ url: naukri("managing-director-md-banyan-careers-india-bengaluru-23-to-30-years-181126000003") }))
      .toMatchObject({ title: "Managing Director MD", company: "Banyan Careers India", location: "Bengaluru" });
    expect(readShared({ url: naukri("director-md-peacock-hr-technologies-bengaluru-20-to-30-years-201126000004") }))
      .toMatchObject({ title: "Director MD", company: "Peacock HR Technologies", location: "Bengaluru" });
    // Two-word cities and several cities.
    expect(readShared({ url: naukri("senior-product-manager-saffron-pay-navi-mumbai-pune-5-to-8-years-101226000005") }))
      .toMatchObject({ title: "Senior Product Manager", company: "Saffron Pay", location: "Navi Mumbai, Pune" });
  });

  it("keeps the whole title when no role word can be found, and takes nothing from other Naukri pages", () => {
    expect(readShared({ url: naukri("operations-excellence-bengaluru-3-to-6-years-101226000006") })).toMatchObject({ title: "Operations Excellence", company: "", location: "Bengaluru" });
    expect(readShared({ url: "https://www.naukri.com/mnjuser/inbox" })).toMatchObject({ title: "", notAJob: "Naukri" });
  });

  it("takes only the title from an iimjobs link, without the years asked for", () => {
    expect(readShared({ url: "https://www.iimjobs.com/j/vice-president-fund-origination-aif-15-20-yrs-1753000" }))
      .toMatchObject({ title: "Vice President Fund Origination AIF", company: "", location: "" });
    expect(readShared({ url: "https://www.iimjobs.com/j/business-development-role-sme-ipo-banking-finance-1753001" }))
      .toMatchObject({ title: "Business Development Role SME IPO Banking Finance", company: "" });
  });

  it("still finds nothing in LinkedIn's bare app links", () => {
    expect(readShared({ url: "https://www.linkedin.com/jobs/view/4477000001/" })).toMatchObject({ title: "", company: "", location: "" });
  });

  it("counts shares by site and how much was filled, never the words", () => {
    expect(shareKind(readShared({ url: naukri("chief-information-officer-kestrel-consulting-services-hyderabad-20-to-30-years-111226000002") }))).toEqual({ site: "naukri", filled: "both" });
    expect(shareKind(readShared({ url: "https://www.iimjobs.com/j/vice-president-fund-origination-aif-15-20-yrs-1753000" }))).toEqual({ site: "iimjobs", filled: "title" });
    expect(shareKind(readShared({ url: "https://www.linkedin.com/jobs/view/4477000001/" }))).toEqual({ site: "linkedin", filled: "none" });
    expect(shareKind(readShared({ url: "https://www.linkedin.com/feed/" }))).toEqual({ site: "linkedin", filled: "not_a_job" });
  });
});

describe("LinkedIn jobs sent from the Chrome extension on a computer (invented jobs, real title shapes)", () => {
  const view = "https://www.linkedin.com/jobs/view/4123456789/";
  const search = "https://www.linkedin.com/jobs/search/?currentJobId=4123456789&keywords=product%20manager";
  it("reads the desktop tab title's bars as title and company, keeping a dash and a city in the title", () => {
    expect(readShared({ title: "(3) Senior Product Manager | Saffron Pay | LinkedIn", url: view })).toMatchObject({ title: "Senior Product Manager", company: "Saffron Pay" });
    expect(readShared({ title: "Senior Product Manager – Search | Saffron Pay | LinkedIn", url: view })).toMatchObject({ title: "Senior Product Manager – Search", company: "Saffron Pay" });
    // The mobile rule for "at Company — City | LinkedIn Jobs" once took "Mumbai | Pfizer" as the city, and left the company blank.
    expect(readShared({ title: "(2) Manager AI/ML Engineer — Mumbai | Orbit Pharma | LinkedIn", url: view })).toMatchObject({ title: "Manager AI/ML Engineer — Mumbai", company: "Orbit Pharma", location: "" });
    expect(readShared({ title: "Data Analyst | Orbit Pharma | Pune, Maharashtra, India | LinkedIn", url: view })).toMatchObject({ title: "Data Analyst", company: "Orbit Pharma", location: "Pune, Maharashtra" });
    // The phone and signed-out titles still read as before.
    expect(readShared({ title: "Head of Procurement at Acme Health — Bengaluru, Karnataka, India | LinkedIn Jobs", url: view })).toMatchObject({ title: "Head of Procurement", company: "Acme Health", location: "Bengaluru, Karnataka" });
    expect(readShared({ title: "Saffron Pay hiring Senior Product Manager in Bengaluru, Karnataka, India | LinkedIn", url: view })).toMatchObject({ title: "Senior Product Manager", company: "Saffron Pay", location: "Bengaluru, Karnataka" });
  });

  it("does not take a search page's tab title for the job's title, and falls back to the job's number", () => {
    for (const title of ["(12) Recommended jobs for you | LinkedIn", "(12) Product Manager Jobs in Bengaluru | LinkedIn", "Jobs | LinkedIn", "Top job picks for you | LinkedIn"]) {
      expect(readShared({ title, url: search, text: "Own the roadmap. ".repeat(30) })).toMatchObject({ title: "", company: "", notAJob: null });
    }
    expect(nameLater(search)).toEqual({ title: "LinkedIn job 4123456789", company: UNNAMED_COMPANY });
  });

  it("prefers the title and company the extension read off the page", () => {
    expect(readShared({ title: "(12) Recommended jobs for you | LinkedIn", url: search, role: "Senior Product Manager", company: "Saffron Pay" }))
      .toMatchObject({ title: "Senior Product Manager", company: "Saffron Pay" });
    // Only the title came from the page: the tab title still gives the company.
    expect(readShared({ title: "Senior PM | Saffron Pay | LinkedIn", url: view, role: "Senior Product Manager" })).toMatchObject({ title: "Senior Product Manager", company: "Saffron Pay" });
  });
});
