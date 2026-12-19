import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BoardError, boardUrl, companyFromBoard, fetchBoard, fetchFeed, fetchHimalayas, parseAshby, parseBoardInput, parseFeed, parseHimalayas, parseGreenhouse, parseLever, summaryOf } from "@/lib/sources/boards";
import { alertQuery, alertUrl, CHANNELS } from "@/lib/sources/channels";
import { readSource } from "@/lib/sources/read";
import { isPublicAddress, publicLookup } from "@/lib/sources/safe-fetch";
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

// Synthetic feeds in the shape each source uses. All companies and people are made up.
const google = (target: string) => `https://www.google.com/url?rct=j&amp;sa=t&amp;url=${target}&amp;ct=ga&amp;cd=abc&amp;usg=xyz`;
const ID = "e18828d6-f33f-4530-9efe-0768d26cdfa5";
const entry = (title: string, link: string, body = "") => `<entry><id>tag:google.com,2013:googlealerts/feed:${title.length}</id><title type="html">${title}</title><link href="${link}"></link><published>2026-12-12T09:30:00Z</published><updated>2026-12-12T10:00:00Z</updated><content type="html">${body}</content><author><name></name></author></entry>`;
const alertFeed = (...entries: string[]) => `<?xml version="1.0" encoding="utf-8"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:idx="urn:atom-extension:indexing"><id>tag:google.com,2005:reader/user/1/state/com.google/alerts/2</id><title>Google Alert - product manager</title><link href="https://www.google.com/alerts/feeds/1/2" rel="self"></link><updated>2026-12-12T10:00:00Z</updated>${entries.join("")}</feed>`;
const rss = (...items: string[]) => `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Jobs</title><link>https://example.com</link>${items.map((i) => `<item>${i}</item>`).join("")}</channel></rss>`;

describe("job feeds", () => {
  it("reads a Google Alert: bold tags out, redirects unwrapped, company from the page title", () => {
    const jobs = parseFeed(alertFeed(
      entry("&lt;b&gt;Product Manager&lt;/b&gt; @ Example AI - Jobs", google(`https://jobs.ashbyhq.com/example-ai/${ID}?utm_source=x`), "Build &lt;b&gt;payments&lt;/b&gt; R&amp;amp;D&amp;nbsp;tools ..."),
      entry("Job Application for Product Manager at Example Ads - Greenhouse", google("https://job-boards.greenhouse.io/exampleads/jobs/8410796")),
      entry("Example Pay - Senior Product Manager - Travel - Lever", google(`https://jobs.lever.co/examplepay/${ID}`)),
      entry("Product Manager - Exam - Lever", google(`https://jobs.lever.co/examco/${ID}`)),
      entry("Example Health is hiring Senior Product Manager, AI job in Bengaluru (Bangalore) | Cutshort", google("https://cutshort.io/job/Senior-Product-Manager-x1")),
      entry("Product Manager at Example Labs \u2022 Bengaluru \u2022 Pune - Wellfound", google("https://wellfound.com/jobs/4875034-product-manager")),
      entry("Product Engineer job at Example Robotics - Instahyre", google("https://www.instahyre.com/job-435859-product-engineer-at-example/")),
    ));
    expect(jobs.map((j) => [j.title, j.company, j.location])).toEqual([
      ["Product Manager", "Example AI", ""], ["Product Manager", "Example Ads", ""], ["Senior Product Manager - Travel", "Example Pay", ""], ["Product Manager", "Exam", ""],
      ["Senior Product Manager, AI", "Example Health", "Bengaluru (Bangalore)"], ["Product Manager", "Example Labs", "Bengaluru, Pune"], ["Product Engineer", "Example Robotics", ""],
    ]);
    expect(jobs[0]).toMatchObject({ url: `https://jobs.ashbyhq.com/example-ai/${ID}`, description: "Build payments R&D tools ...", published_at: "2026-12-12T09:30:00.000Z" });
    expect(new Set(jobs.map((j) => j.external_id)).size).toBe(7);
  });

  it("leaves out search pages, company pages, unsafe links and repeats", () => {
    const job = entry("Product Manager at Example Labs - Wellfound", google("https://wellfound.com/jobs/1-product-manager"));
    const jobs = parseFeed(alertFeed(job, job,
      entry("Product Manager Jobs in Bengaluru, India - 2027 - Wellfound", google("https://wellfound.com/role/l/product-manager/bengaluru")),
      entry("Example AI Careers - Instahyre", google("https://www.instahyre.com/example-ai-careers/")),
      entry("120+ Product Manager jobs", google("https://example.com/search")),
      entry("Product Manager", google("http://example.com/jobs/1")), entry("Product Manager", google("https://192.168.0.4/jobs/1")), entry("Product Manager", "javascript:alert(1)")));
    expect(jobs.map((j) => j.url)).toEqual(["https://wellfound.com/jobs/1-product-manager"]);
  });

  it("reads RSS 2.0: We Work Remotely, CDATA and redirected links", () => {
    const [wwr, other] = parseFeed(rss(
      `<title>Example Co: Senior Product Manager &amp; Lead</title><region>Anywhere in the World</region><country>\u{1F1EE}\u{1F1F3} India</country><type>Full-Time</type><category>Product</category><description>&lt;p&gt;Own the &lt;b&gt;roadmap&lt;/b&gt;&lt;/p&gt;</description><pubDate>Wed, 02 Dec 2026 00:12:31 +0000</pubDate><link>https://weworkremotely.com/remote-jobs/example-pm?utm_source=rss&amp;utm_medium=feed</link>`,
      `<title><![CDATA[<b>Data</b> Analyst]]></title><link><![CDATA[https://www.google.com/url?url=https%3A%2F%2Fexample.com%2Fjobs%2F9&sa=t]]></link><pubDate>Tue, 01 Dec 2026 08:00:00 GMT</pubDate><description><![CDATA[<p>SQL</p><script>bad()</script>]]></description>`,
    ));
    expect(wwr).toMatchObject({ title: "Senior Product Manager & Lead", company: "Example Co", location: "India", workplace: "remote", employment_type: "Full-Time", department: "Product", url: "https://weworkremotely.com/remote-jobs/example-pm", description: "Own the roadmap", published_at: "2026-12-02T00:12:31.000Z" });
    expect(other).toMatchObject({ title: "Data Analyst", company: "example.com", url: "https://example.com/jobs/9", description: "SQL" });
  });

  it("accepts an empty feed, refuses other pages, and stays quick on hostile input", () => {
    expect(parseFeed(alertFeed())).toEqual([]);
    expect(() => parseFeed("<!doctype html><html><body>Sign in</body></html>")).toThrow(/not an RSS feed/);
    const t = Date.now();
    parseFeed(`<rss version="2.0">${"<item><title>".repeat(200_000)}`);
    parseFeed(`<rss version="2.0">${"<".repeat(2_000_000)}`);
    parseFeed(rss(...Array.from({ length: 300 }, (_, i) => `<title>x</title><link>https://example.com/jobs/${i}</link><description><![CDATA[${"<script".repeat(3000)}]]></description>`)));
    expect(Date.now() - t).toBeLessThan(5000);
  });

  it("checks every redirect, and limits their number and the size", async () => {
    const asked: string[] = [];
    const serve = (next: (url: string) => Response) => async (url: string, init: RequestInit) => { asked.push(url); expect(init.redirect).toBe("manual"); return next(url); };
    const to = (location: string) => new Response(null, { status: 302, headers: { location } });
    const ok = await fetchFeed("https://example.com/a", serve((u) => (u.endsWith("/a") ? to("/b") : new Response(alertFeed()))));
    expect(ok).toEqual([]);
    expect(asked).toEqual(["https://example.com/a", "https://example.com/b"]);
    asked.length = 0;
    for (const bad of ["http://example.com/x", "https://127.0.0.1/x", "https://example.com:8080/x", "https://metadata.internal/"]) {
      await expect(fetchFeed("https://example.com/a", serve(() => to(bad)))).rejects.toThrow(/redirected somewhere/);
    }
    expect(new Set(asked)).toEqual(new Set(["https://example.com/a"]));
    await expect(fetchFeed("http://example.com/a", serve(() => new Response("")))).rejects.toThrow(/https/);
    await expect(fetchFeed("https://example.com/loop", serve(() => to("/loop")))).rejects.toThrow(/too many/);
    await expect(fetchFeed("https://example.com/a", serve(() => new Response("x".repeat(6 * 1024 * 1024))))).rejects.toThrow(/too large/);
    await expect(fetchFeed("https://example.com/a", serve(() => new Response("", { status: 404 })))).rejects.toMatchObject({ status: "not_found" });
  });

  it("connects only to public addresses", async () => {
    for (const a of ["127.0.0.1", "10.0.0.1", "172.31.0.1", "192.168.1.1", "169.254.169.254", "100.100.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255"]) expect(isPublicAddress(a, 4), a).toBe(false);
    for (const a of ["::1", "::", "fe80::1", "fd12::1", "::ffff:10.0.0.1", "64:ff9b::a00:1", "2002:a00:1::", "2001:db8::1"]) expect(isPublicAddress(a, 6), a).toBe(false);
    expect(isPublicAddress("142.250.183.4", 4)).toBe(true);
    expect(isPublicAddress("2404:6800:4009:80b::2004", 6)).toBe(true);
    const err = await new Promise((resolve) => publicLookup("localhost", {}, (e) => resolve(e)));
    expect(String(err)).toMatch(/not a public address/);
  });
});

describe("channels", () => {
  const now = Date.UTC(2026, 11, 13);
  const job = (slug: string, over: object = {}) => ({
    title: "Senior Product Manager", companyName: "Example Co", employmentType: "Full Time", minSalary: 3000000, maxSalary: 4500000, currency: "INR", salaryPeriod: "annual",
    locationRestrictions: ["India"], description: "<p>Own it</p>", pubDate: now / 1000 - 3600, expiryDate: now / 1000 + 86400,
    applicationLink: `https://himalayas.app/companies/example/jobs/${slug}?utm_source=api`, guid: `https://himalayas.app/companies/example/jobs/${slug}`, ...over,
  });

  it("reads Himalayas, keeps its link unchanged and leaves out closed jobs", () => {
    const jobs = parseHimalayas({ jobs: [job("a"), job("b", { expiryDate: now / 1000 - 1 }), job("c", { locationRestrictions: ["Canada", "India", "Mexico"] }), job("d", { locationRestrictions: [], minSalary: null, maxSalary: null })] }, now);
    expect(jobs.map((j) => [j.external_id, j.location])).toEqual([["example/a", "India"], ["example/c", "India and 2 other countries"], ["example/d", "Worldwide"]]);
    expect(jobs[0]).toMatchObject({ url: "https://himalayas.app/companies/example/jobs/a?utm_source=api", workplace: "remote", compensation: "INR 3,000,000 to 4,500,000 a year", expires_at: new Date(now + 86_400_000).toISOString() });
  });

  it("searches Himalayas for each role and keeps only jobs for those roles", async () => {
    const asked: URL[] = [];
    const fetcher = async (url: string) => { const u = new URL(url); asked.push(u); return Response.json({ jobs: u.searchParams.get("page") === "1" ? [job("a", { expiryDate: 4e9 }), job("b", { title: "Accountant", expiryDate: 4e9 })] : [] }); };
    const ch = CHANNELS.find((c) => c.provider === "himalayas")!;
    expect(await fetchHimalayas(ch.url, ["Product Manager"], fetcher)).toHaveLength(2);
    const kept = await readSource({ provider: "himalayas", board: "feed-x", company: ch.name, feed_url: ch.url }, "Product Manager, Program Manager", fetcher);
    expect(kept.map((j) => j.title)).toEqual(["Senior Product Manager"]);
    expect(new Set(asked.map((u) => u.searchParams.get("q")))).toEqual(new Set(["Product Manager", "Program Manager"]));
    expect(asked.every((u) => u.origin === "https://himalayas.app" && u.searchParams.get("country") === "IN")).toBe(true);
  });

  it("leaves out We Work Remotely jobs limited to another region", async () => {
    const item = (n: number, region: string, title = "Product Manager") => `<title>Example ${n}: ${title}</title><region>${region}</region><link>https://weworkremotely.com/remote-jobs/${n}</link>`;
    const ch = CHANNELS.find((c) => c.id === "wwr-product")!;
    const jobs = await readSource({ provider: "rss", board: "feed-x", company: ch.name, feed_url: ch.url }, "Product Manager",
      async () => new Response(rss(item(1, "Anywhere in the World"), item(2, "USA Only"), item(3, "Asia Only"), item(4, "Anywhere in the World", "Designer"), item(5, "California"))));
    expect(jobs.map((j) => j.company)).toEqual(["Example 1", "Example 3"]);
  });

  it("builds Google Alert searches from choices", () => {
    expect(alertQuery({ role: 'Product "Manager"', city: "Pune", sites: ["wellfound", "cutshort"] })).toBe('"Product Manager" "Pune" (site:wellfound.com/jobs OR site:cutshort.io/job)');
    expect(alertQuery({ role: "Product Manager", sites: ["wellfound"] })).toBe('"Product Manager" site:wellfound.com/jobs');
    // Pages say Bangalore as often as Bengaluru: either choice looks for both.
    expect(alertQuery({ role: "COO", city: "Bengaluru", sites: ["instahyre"] })).toBe('"COO" ("Bengaluru" OR "Bangalore") site:instahyre.com');
    expect(alertQuery({ role: "COO", city: "gurgaon", sites: ["instahyre"] })).toBe('"COO" ("Gurugram" OR "Gurgaon") site:instahyre.com');
    expect(alertQuery({ company: "Zepto", role: "", sites: ["instahyre"] })).toBe('"Zepto" site:instahyre.com');
    expect(alertUrl('"A & B" site:x')).toBe("https://www.google.com/alerts?q=%22A%20%26%20B%22%20site%3Ax");
  });
});
