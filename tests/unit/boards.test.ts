import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BoardError, boardUrl, companyFromBoard, fetchBoard, parseAshby, parseBoardInput, parseGreenhouse, parseLever, summaryOf } from "@/lib/sources/boards";
import { htmlToText } from "@/lib/sources/html";

const fixture = (name: string) => JSON.parse(readFileSync(`fixtures/boards/${name}.json`, "utf8"));

describe("B2 board links", () => {
  it("recognises careers links and short forms on the three providers", () => {
    expect(parseBoardInput("https://boards.greenhouse.io/examplefintech")).toEqual({ provider: "greenhouse", board: "examplefintech" });
    expect(parseBoardInput("job-boards.greenhouse.io/examplefintech/jobs/123")).toEqual({ provider: "greenhouse", board: "examplefintech" });
    expect(parseBoardInput("https://boards.greenhouse.io/embed/job_board?for=acme")).toEqual({ provider: "greenhouse", board: "acme" });
    expect(parseBoardInput("https://jobs.lever.co/examplestartup/abc")).toEqual({ provider: "lever", board: "examplestartup" });
    expect(parseBoardInput("https://jobs.ashbyhq.com/exampleai")).toEqual({ provider: "ashby", board: "exampleai" });
    expect(parseBoardInput("https://api.ashbyhq.com/posting-api/job-board/exampleai")).toEqual({ provider: "ashby", board: "exampleai" });
    expect(parseBoardInput("Lever: examplestartup")).toEqual({ provider: "lever", board: "examplestartup" });
  });

  it("refuses other sites, including job sites we do not read", () => {
    for (const bad of ["https://www.linkedin.com/jobs/view/1", "https://www.naukri.com/job-listings-x", "https://example.com/careers",
      "https://jobs.lever.co/", "https://jobs.lever.co/..%2F..", "greenhouse:../x", "javascript:alert(1)", ""]) {
      expect(parseBoardInput(bad), bad).toBeNull();
    }
  });

  it("only ever builds URLs on the providers' API hosts", () => {
    expect(boardUrl("greenhouse", "acme")).toBe("https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true");
    expect(boardUrl("lever", "acme")).toBe("https://api.lever.co/v0/postings/acme?mode=json");
    expect(boardUrl("ashby", "acme")).toBe("https://api.ashbyhq.com/posting-api/job-board/acme?includeCompensation=true");
    expect(() => boardUrl("lever", "../x")).toThrow();
    expect(companyFromBoard("example-fin_tech")).toBe("Example Fin Tech");
  });
});

describe("B2 parsing", () => {
  it("Greenhouse: decodes the encoded HTML, keeps workplace and department, drops unsafe or empty postings", () => {
    const list = parseGreenhouse(fixture("greenhouse"), "Fallback Co");
    expect(list.map((p) => p.external_id)).toEqual(["9000001", "9000002"]);
    const [a, b] = list;
    expect(a).toMatchObject({ title: "Senior Product Manager, Payments", company: "Example Fintech", location: "Bengaluru, India", workplace: "hybrid", department: "Product" });
    expect(a.description).toBe("You will own the payments roadmap & partner teams.\n• 6+ years in product\n• UPI experience");
    expect(a.published_at).toBe("2026-11-20T14:00:00.000Z");
    expect(b.company).toBe("Fallback Co");
  });

  it("Lever: plain description plus lists, salary, remote and commitment", () => {
    const [a, b] = parseLever(fixture("lever"), "Example Startup");
    expect(a).toMatchObject({ title: "Growth Marketing Manager", company: "Example Startup", workplace: "onsite", employment_type: "Full-time", department: "Marketing, Growth", compensation: "INR 3,000,000 to 4,500,000 per-year-salary" });
    expect(a.description).toContain("Lead paid and organic growth.\n\nWhat you bring\n• 5 years in B2C marketing");
    expect(a.description).toContain("equal opportunity");
    expect(a.published_at).toBe(new Date(1764000000000).toISOString());
    expect(b).toMatchObject({ workplace: "remote", description: "Short engagements.", published_at: null });
  });

  it("Ashby: skips unlisted postings and reads compensation and employment type", () => {
    const list = parseAshby(fixture("ashby"), "Example AI");
    expect(list.map((p) => p.title)).toEqual(["Strategy & Operations Manager", "Product Designer"]);
    expect(list[0]).toMatchObject({ workplace: "onsite", employment_type: "Full Time", compensation: "₹40L - ₹55L", department: "Operations, Strategy" });
    expect(list[1]).toMatchObject({ workplace: "remote", employment_type: "Part Time", description: "Design things" });
  });

  it("rejects responses that are not job data", () => {
    expect(() => parseGreenhouse({ nope: 1 }, "x")).toThrow(BoardError);
    expect(() => parseLever({ jobs: [] }, "x")).toThrow(BoardError);
    expect(() => parseAshby([], "x")).toThrow(BoardError);
  });

  it("turns HTML into plain text without keeping any markup", () => {
    expect(htmlToText("<script>x()</script><h2>Role</h2><p>A&nbsp;&amp;&#39;B&#x27;</p><img src=x onerror=y>")).toBe("Role\nA &'B'");
    const long = "word ".repeat(300);
    const s = summaryOf(long);
    expect(s.length).toBeLessThanOrEqual(600);
    expect(s.endsWith("…")).toBe(true);
  });
});

describe("B2 fetching", () => {
  const respond = (body: string, init: ResponseInit = {}, url = "https://api.lever.co/v0/postings/x?mode=json") =>
    async () => Object.defineProperty(new Response(body, init), "url", { value: url });

  it("reads a board, newest first", async () => {
    const list = await fetchBoard("lever", "x", "X", respond(JSON.stringify(fixture("lever"))));
    expect(list[0].title).toBe("Growth Marketing Manager");
  });

  it("maps 404 to not found, other errors to failed", async () => {
    await expect(fetchBoard("lever", "x", "X", respond("{}", { status: 404 }))).rejects.toMatchObject({ status: "not_found" });
    await expect(fetchBoard("lever", "x", "X", respond("{}", { status: 500 }))).rejects.toMatchObject({ status: "failed" });
    await expect(fetchBoard("lever", "x", "X", respond("<html>"))).rejects.toMatchObject({ status: "failed" });
    await expect(fetchBoard("lever", "x", "X", async () => { throw new TypeError("fetch failed"); })).rejects.toMatchObject({ status: "failed" });
  });

  it("refuses redirects off the API host and oversized boards", async () => {
    await expect(fetchBoard("lever", "x", "X", respond("[]", {}, "https://evil.example/x"))).rejects.toThrow(/unexpected/);
    await expect(fetchBoard("lever", "x", "X", respond("[]", { headers: { "content-length": String(50 * 1024 * 1024) } }))).rejects.toThrow(/too large/);
    const big = "[" + " ".repeat(16 * 1024 * 1024) + "]";
    await expect(fetchBoard("lever", "x", "X", respond(big))).rejects.toThrow(/too large/);
  });

  it("keeps at most 500 postings", async () => {
    const many = Array.from({ length: 700 }, (_, i) => ({ id: `id-${i}`, text: `Role ${i}`, hostedUrl: `https://jobs.lever.co/x/${i}`, categories: {} }));
    expect(await fetchBoard("lever", "x", "X", respond(JSON.stringify(many)))).toHaveLength(500);
  });
});
