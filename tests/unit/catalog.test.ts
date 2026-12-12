import { describe, expect, it } from "vitest";
import { boardUrl, fetchBoard, fetchDescription, parseSmartRecruiters, type Fetcher } from "@/lib/sources/boards";
import { hasDesiredRoles, pickForCandidate, titleHasRole, type CatalogInputs } from "@/lib/services/catalog";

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

  it("gives only roles the candidate wants that nothing rules out, full matches first", () => {
    const picked = pickForCandidate(inputs("Product Manager"));
    // 1 is not a wanted role, 2 and 6 are only related (not enough for the feed), 4 is in the wrong
    // city, 7, 8 and 10 are remote only abroad. 9 names no place, so its location is shown as one to check.
    expect(picked.map((p) => [p.id, p.level])).toEqual([["3", "meets"], ["5", "meets"], ["9", "meets"]]);
    expect(picked[0].match.criteria[0].result).toBe("meets");
  });

  it("needs the wanted role as a phrase in the title", () => {
    expect(titleHasRole("Sr. Product Manager II - Voice AI", "Program Manager, Product Manager")).toBe(true);
    expect(titleHasRole("Senior Supply Chain Program Manager", "Program Manager")).toBe(true);
    expect(titleHasRole("Product Marketing Manager", "Product Manager")).toBe(false);
    expect(titleHasRole("Manager", "Product Manager")).toBe(false);
  });

  it("gives nothing without desired roles", () => {
    expect(pickForCandidate(inputs(""))).toEqual([]);
    expect(hasDesiredRoles({ desired_roles: "  " })).toBe(false);
    expect(hasDesiredRoles({ desired_roles: "Product Manager" })).toBe(true);
  });

  it("gives at most 200", () => {
    const many = Array.from({ length: 450 }, (_, i) => ({ id: `${i}`, title: "Product Manager", location: "Bengaluru", workplace: null, compensation: null }));
    expect(pickForCandidate(inputs("Product Manager", { postings: many }))).toHaveLength(200);
  });
});
