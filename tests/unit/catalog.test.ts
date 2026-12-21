import { describe, expect, it, vi } from "vitest";
import { boardUrl, fetchBoard, fetchDescription, parseSmartRecruiters, type Fetcher } from "@/lib/sources/boards";
import { deliveryDue, detailRows, pickForCandidate, runCatalog, shortlist, titleHasRole, type CatalogInputs } from "@/lib/services/catalog";
import { hasRoles, rolesFor } from "@/lib/fit/match";

const respond = (body: unknown, url: string, status = 200) =>
  Object.defineProperty(new Response(JSON.stringify(body), { status }), "url", { value: url });

// Synthetic SmartRecruiters pages, shaped like the public Posting API.
const srPosting = (id: string, name: string, city = "Bengaluru", extra: Record<string, unknown> = {}) => ({
  id, name, releasedDate: "2026-12-10T10:00:00.000Z", company: { name: "Synthetic Co" },
  location: { city, country: "in", remote: false, hybrid: true, fullLocation: `${city}, KA, India` },
  typeOfEmployment: { label: "Full-time" }, department: { label: "Product" }, ...extra,
});

describe("Jobs for you: SmartRecruiters", () => {
  it("reads postings into the stored shape, with the public posting link", () => {
    const [p] = parseSmartRecruiters({ content: [srPosting("6000000001", "Product Manager")] }, "syntheticco", "Synthetic");
    expect(p).toMatchObject({
      external_id: "6000000001", title: "Product Manager", company: "Synthetic Co", location: "Bengaluru, KA, India",
      workplace: "hybrid", employment_type: "Full-time", department: "Product",
      url: "https://jobs.smartrecruiters.com/syntheticco/6000000001", published_at: "2026-12-10T10:00:00.000Z",
    });
  });

  it("drops postings with an unusable id and refuses other shapes", () => {
    expect(parseSmartRecruiters({ content: [srPosting("../x", "PM")] }, "b", "B")).toEqual([]);
    expect(() => parseSmartRecruiters({ jobs: [] }, "b", "B")).toThrow(/job data/);
  });

  it("pages through up to 500 postings", async () => {
    const urls: string[] = [];
    const fetcher: Fetcher = async (url) => {
      urls.push(url);
      const offset = Number(new URL(url).searchParams.get("offset"));
      const content = Array.from({ length: offset < 200 ? 100 : 30 }, (_, i) => srPosting(`${offset + i + 1}`, `Role ${offset + i}`));
      return respond({ offset, limit: 100, totalFound: 230, content }, url);
    };
    const all = await fetchBoard("smartrecruiters", "syntheticco", "Synthetic", fetcher);
    expect(all).toHaveLength(230);
    expect(urls).toHaveLength(3);
    expect(urls[0]).toBe(boardUrl("smartrecruiters", "syntheticco"));
  });

  it("reads one posting's full description for saving", async () => {
    const fetcher: Fetcher = async (url) => respond({ jobAd: { sections: {
      jobDescription: { title: "Job Description", text: "<p>Own the <b>roadmap</b>.</p>" },
      qualifications: { title: "Qualifications", text: "<ul><li>5 years</li></ul>" },
    } } }, url);
    const text = await fetchDescription("smartrecruiters", "syntheticco", "Synthetic", "6000000001", fetcher);
    expect(text).toMatch(/Job Description\nOwn the roadmap\./);
    expect(text).toMatch(/Qualifications\n.*5 years/);
    expect(await fetchDescription("smartrecruiters", "syntheticco", "S", "../etc", fetcher)).toBeNull();
  });

  it("asks Greenhouse for a light list when descriptions are not needed", () => {
    expect(boardUrl("greenhouse", "acme", { light: true })).toBe("https://boards-api.greenhouse.io/v1/boards/acme/jobs");
    expect(boardUrl("greenhouse", "acme")).toContain("content=true");
  });
});

describe("Jobs for you: picking", () => {
  const inputs = (desired_roles: string, extra: Partial<CatalogInputs> = {}): CatalogInputs => ({
    profile_version: "pv",
    data: { full_name: "Synthetic Candidate", location: "Bengaluru", facts: [] },
    preferences: { desired_roles, locations: "Bangalore", work_arrangement: "any" },
    postings: [
      { id: "1", title: "Data Engineer", location: "Bengaluru", workplace: "hybrid", compensation: null },
      { id: "2", title: "Product Analyst", location: "Bengaluru", workplace: "onsite", compensation: null },
      { id: "3", title: "Senior Product Manager", location: "Bengaluru, India", workplace: "hybrid", compensation: null },
      { id: "4", title: "Product Manager", location: "San Francisco", workplace: "onsite", compensation: null },
      { id: "5", title: "Product Manager, Growth", location: "Remote - India", workplace: "remote", compensation: null },
      { id: "6", title: "Product Marketing Manager", location: "Bengaluru", workplace: "hybrid", compensation: null },
      { id: "7", title: "Staff Product Manager", location: "Remote - US", workplace: "remote", compensation: null },
      { id: "8", title: "Product Manager", location: "Remote - Chicago; Remote - Houston", workplace: "remote", compensation: null },
      { id: "9", title: "Product Manager", location: "Remote", workplace: "remote", compensation: null },
      { id: "10", title: "Product Manager", location: "Singapore · Remote", workplace: "remote", compensation: null },
    ],
    ...extra,
  });

  it("gives wanted roles in the candidate's place or remote anywhere, full matches first", () => {
    const picked = pickForCandidate(inputs("Product Manager"));
    // 1 is not a wanted role, 2 and 6 are only related (with no skills to back them), 4 is on site
    // in another city. Remote roles anywhere are given, with eligibility shown as one to check.
    expect(picked.map((p) => p.id)).toEqual(["3", "5", "7", "8", "9", "10"]);
    expect(picked.find((p) => p.id === "7")!.match.criteria[1]).toMatchObject({ result: "unknown", note: expect.stringContaining("Check that they hire from India") });
  });

  it("adds related titles that ask for at least three of the candidate's skills, and ranks own place first", () => {
    const withSkills = (desired: string) => ({ ...inputs(desired), data: { full_name: "Synthetic Candidate", location: "Bengaluru", facts: [], skills: ["SQL", "A/B testing", "Roadmapping", "Jira"] } });
    const texts = new Map([
      ["2", "Product Analyst: SQL dashboards, A/B testing and roadmapping."], // not related enough: lacks "Manager"
      ["6", "You will own SQL dashboards, run A/B testing and keep the roadmapping process honest."],
      ["9", "Roadmapping, Jira and SQL every day; A/B testing culture."],
      ["3", "SQL."],
    ]);
    const picked = pickForCandidate(withSkills("Product Manager"), texts);
    // Full matches: Bengaluru (3, 5) before remote elsewhere, where 9 leads on skills; then related 6.
    expect(picked.map((p) => p.id)).toEqual(["3", "5", "9", "7", "8", "10", "6"]);
    expect(picked[2].match.skills).toEqual(["SQL", "A/B testing", "Roadmapping", "Jira"]);
    const related = picked.at(-1)!;
    expect(related.level).toBe("partly");
    expect(related.match.criteria[0]).toMatchObject({ result: "partly", note: expect.stringContaining("asks for 3 of your skills") });
    // The shortlist is what gets its text read: titles with every word of a role, in a suitable place.
    expect(shortlist(withSkills("Product Manager"))).toEqual(["3", "5", "6", "7", "8", "9", "10"]);
  });

  it("needs the wanted role as a phrase in the title", () => {
    expect(titleHasRole("Sr. Product Manager II - Voice AI", "Program Manager, Product Manager")).toBe(true);
    expect(titleHasRole("Senior Supply Chain Program Manager", "Program Manager")).toBe(true);
    expect(titleHasRole("Product Marketing Manager", "Product Manager")).toBe(false);
    expect(titleHasRole("Manager", "Product Manager")).toBe(false);
    expect(titleHasRole("Product Manager, Payments", "Senior Product Manager")).toBe(true);
  });

  it("uses the headline when no roles are chosen, and gives nothing without either", () => {
    const headline = { ...inputs(""), data: { full_name: "Synthetic Candidate", location: "Bengaluru", facts: [], headline: "Senior Product Manager | Fintech" } };
    expect(rolesFor({}, headline.data)).toBe("Senior Product Manager");
    // "Senior Product Manager" from the headline: other seniorities count too, as partly.
    expect(pickForCandidate(headline).map((p) => [p.id, p.level])).toEqual([["3", "meets"], ["5", "partly"], ["7", "partly"], ["8", "partly"], ["9", "partly"], ["10", "partly"]]);
    expect(pickForCandidate(inputs(""))).toEqual([]);
    expect(hasRoles({ desired_roles: "  " }, { full_name: "x" })).toBe(false);
    expect(hasRoles({ desired_roles: "Product Manager" }, { full_name: "x" })).toBe(true);
  });

  it("keeps up to 6,000 characters of each posting's text, with its line breaks", () => {
    const [row] = detailRows([{ external_id: "a", description: "Own   the\n\n\n\n• roadmap \r\n• Run SQL " + "x".repeat(7000) } as never]);
    expect(row.details.startsWith("Own the\n\n• roadmap\n• Run SQL x")).toBe(true);
    expect(row.details).toHaveLength(6000);
  });

  it("leaves out postings with no text, so a list without descriptions never blanks one read before", () => {
    expect(detailRows([{ external_id: "a", description: "" }, { external_id: "b", description: "  \n " }, { external_id: "c", description: "Lead pricing" }] as never)).toEqual([{ external_id: "c", details: "Lead pricing" }]);
  });

  it("gives at most 200", () => {
    const many = Array.from({ length: 450 }, (_, i) => ({ id: `${i}`, title: "Product Manager", location: "Bengaluru", workplace: null, compensation: null }));
    expect(pickForCandidate(inputs("Product Manager", { postings: many }))).toHaveLength(200);
  });
});

describe("deliveryDue", () => {
  const now = Date.parse("2026-12-13T10:00:00Z");
  it("is first when nothing was delivered for this profile, so the page waits for it", () => {
    expect(deliveryDue(null, "pv-2", now)).toBe("first");
    expect(deliveryDue({ profile_version: "pv-1", delivered_at: "2026-12-13T09:59:00Z" }, "pv-2", now)).toBe("first");
    expect(deliveryDue({ profile_version: null, delivered_at: "2026-12-13T09:59:00Z" }, "pv-2", now)).toBe("first");
  });
  it("is fresh within the hour and stale after it (the top-up runs after the page is sent)", () => {
    expect(deliveryDue({ profile_version: "pv-2", delivered_at: "2026-12-13T09:30:00Z" }, "pv-2", now)).toBe("fresh");
    expect(deliveryDue({ profile_version: "pv-2", delivered_at: "2026-12-13T08:59:00Z" }, "pv-2", now)).toBe("stale");
  });
});

describe("Scheduled delivery", () => {
  it("reaches the candidates behind a full page of failing ones, trying each failing one once", async () => {
    const failing = Array.from({ length: 25 }, (_, i) => `bad-${i}`);
    const delivered: string[] = [];
    const tried: string[] = [];
    // Like the database: only a recorded delivery takes a candidate off the due list.
    const rpc = async (fn: string, args: { p_user: string; p_limit: number }) => {
      if (fn === "cron_catalog_due") {
        return { data: [...failing, "good-1", "good-2"].filter((u) => !delivered.includes(u)).slice(0, args.p_limit).map((user_id) => ({ user_id })), error: null };
      }
      if (fn === "cron_catalog_inputs") {
        tried.push(args.p_user);
        if (args.p_user.startsWith("bad")) return { data: null, error: { code: "57014", message: "canceling statement" } };
        return { data: { profile_version: "v", data: { full_name: "Synthetic Candidate" }, preferences: {}, postings: [] }, error: null };
      }
      delivered.push(args.p_user);
      return { data: 3, error: null };
    };
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const r = await runCatalog({ anon: { rpc } as never, secret: "s", readBudgetMs: 0, deliverBudgetMs: 5_000 });
      expect(r).toMatchObject({ candidates: 27, candidates_failed: 25, candidates_skipped: 0, delivered: 6 });
      expect(tried).toEqual([...failing, "good-1", "good-2"]);
      expect(log).toHaveBeenCalledTimes(25);
    } finally {
      log.mockRestore();
    }
  });
});
