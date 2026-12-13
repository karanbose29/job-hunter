/** The landing page's preview: what it reads from a CV, how it scores, and the endpoint's limits. */
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/anon", () => ({ anonClient: () => ({ rpc }) }));

import { POST } from "@/app/api/trial/preview/route";
import { rateLimiter } from "@/lib/rate-limit";
import { cvSignals, scoreCandidate, type Preview } from "@/lib/services/match-preview";

const job = (n: number, extra: Record<string, unknown> = {}) => ({
  id: `00000000-0000-4000-8000-00000000000${n}`, title: "Senior Product Manager", company: `Synthetic ${n}`, location: "Bengaluru",
  workplace: "hybrid" as const, compensation: null, url: `https://jobs.lever.co/synthetic/${n}`, provider: "lever", skills: ["SQL", "Payments"], ...extra,
});

let caller = 0;
const send = (name: string, bytes: Uint8Array<ArrayBuffer> | string, headers: Record<string, string> = {}) => {
  const body = new FormData();
  body.set("cv", new File([bytes], name));
  return POST(new Request("https://job-hunter.test/api/trial/preview", { method: "POST", body, headers: { host: "job-hunter.test", "x-real-ip": `10.0.0.${caller}`, ...headers } }));
};
const fixture = (name: string) => new Uint8Array(readFileSync(`fixtures/${name}`));

beforeEach(() => {
  caller++; // a new address for each test, so the limit starts fresh
  vi.stubEnv("JOB_SOURCES_ENABLED", "1");
  rpc.mockReset();
  rpc.mockResolvedValue({ data: { total: 7981, postings: [1, 2, 3, 4, 5, 6].map((n) => job(n)) }, error: null });
});

describe("POST /api/trial/preview", () => {
  it.each(["synthetic-cv.pdf", "synthetic-cv.txt", "synthetic-cv.docx"])("answers %s with five scored roles", async (name) => {
    const res = await send(name, fixture(name));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    const body = (await res.json()) as Preview;
    expect(body.totalCatalogCount).toBe(7981);
    expect(body.extractedSummary.detectedRoles[0]).toBe("Senior Product Manager");
    expect(body.extractedSummary.topSkills.slice(0, 2).sort()).toEqual(["Payments", "SQL"]);
    expect(body.extractedSummary.locationHint).toContain("Bengaluru");
    expect(body.matches).toHaveLength(5);
    expect(body.matches[0]).toMatchObject({ ats: "lever", external_url: "https://jobs.lever.co/synthetic/1", score: 76, matchReasons: ["Matches your role", "In Bengaluru", "Mentions SQL and Payments"] });
    expect(body.agentPrepPreview).toContain("SQL and Payments");
  });

  it("only reads the job list, and neither sends on nor returns contact details or names", async () => {
    const res = await send("synthetic-cv.txt", fixture("synthetic-cv.txt"));
    expect(rpc.mock.calls.map((c) => c[0])).toEqual(["preview_candidates"]);
    expect(Object.keys(rpc.mock.calls[0][1]).sort()).toEqual(["p_cities", "p_roles", "p_secret", "p_skills"]);
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_roles: ["product manager", "product analyst"], p_cities: ["bengaluru", "bangalore"] });
    const leaked = /asha|rao|example\.com|90000|lumen|northwind/i;
    expect(JSON.stringify(rpc.mock.calls)).not.toMatch(leaked);
    expect(await res.text()).not.toMatch(leaked);
  });

  it("refuses other sites, including an origin of null", async () => {
    for (const origin of ["null", "https://evil.test", "not a url"]) expect((await send("cv.txt", "x", { origin })).status).toBe(403);
    expect((await send("synthetic-cv.txt", fixture("synthetic-cv.txt"), { origin: "https://job-hunter.test" })).status).toBe(200);
  });

  it("refuses files that are too large, empty, or not a CV format", async () => {
    expect((await send("cv.pdf", new Uint8Array(4 * 1024 * 1024 + 1))).status).toBe(400);
    expect((await send("cv.txt", "small", { "content-length": String(50 * 1024 * 1024) })).status).toBe(400);
    expect((await send("cv.pdf", "")).status).toBe(400);
    expect((await send("cv.png", "x")).status).toBe(415);
    expect((await send("cv.pdf", new Uint8Array([0x4d, 0x5a, 0, 1, 2, 3]))).status).toBe(415); // a program named .pdf
    expect((await POST(new Request("https://job-hunter.test/api/trial/preview", { method: "POST", body: "{}", headers: { "content-type": "application/json" } }))).status).toBe(415);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("allows five an hour from one address, and wrong files do not use one up", async () => {
    expect((await send("cv.png", "x")).status).toBe(415);
    for (let i = 0; i < 5; i++) expect((await send("synthetic-cv.txt", fixture("synthetic-cv.txt"))).status).toBe(200);
    const res = await send("synthetic-cv.txt", fixture("synthetic-cv.txt"));
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(3500);
    expect((await res.json()).error).toMatch(/free account/);
  });

  it("says when a file has no text, and when the job list is down, without logging the CV", async () => {
    expect((await send("cv.txt", "too short")).status).toBe(422);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    rpc.mockResolvedValue({ data: null, error: { code: "57014", message: "canceled" } });
    expect((await send("synthetic-cv.txt", fixture("synthetic-cv.txt"))).status).toBe(503);
    expect(log.mock.calls.flat().join(" ")).toBe("match preview: preview_candidates failed: 57014");
    log.mockRestore();
  });

  it("answers with no matches rather than failing when nothing is close", async () => {
    rpc.mockResolvedValue({ data: { total: 10, postings: [job(1, { title: "Forklift Operator" })] }, error: null });
    const body = (await (await send("synthetic-cv.txt", fixture("synthetic-cv.txt"))).json()) as Preview;
    expect(body).toMatchObject({ matches: [], agentPrepPreview: null, totalCatalogCount: 10 });
  });

  it("shows at most two roles from one company and drops repeats", async () => {
    rpc.mockResolvedValue({ data: { total: 4, postings: [job(1), job(2, { company: "Synthetic 1" }), job(3, { company: "Synthetic 1", title: "Product Manager, Growth" }), job(4, { company: "Synthetic 1", title: "Product Manager, Core" })] }, error: null });
    const body = (await (await send("synthetic-cv.txt", fixture("synthetic-cv.txt"))).json()) as Preview;
    expect(body.matches.map((m) => m.title)).toEqual(["Senior Product Manager", "Product Manager, Growth"]);
  });
});

describe("cvSignals", () => {
  it("finds skills and a role in a CV with no headings", () => {
    const s = cvSignals("Synthetic Person\nperson@example.test | linkedin.com/in/someone\nMarketing Manager at Synthetic Co\nRan Google Ads and SEO with HubSpot for a SaaS company in Pune.");
    expect(s.roles).toEqual(["Marketing Manager"]);
    expect(s.skills).toEqual(expect.arrayContaining(["SEO", "Google Ads", "HubSpot", "SaaS"]));
  });
  it("counts a skill once when the CV lists a longer form of it", () => {
    expect(cvSignals("Synthetic Person\nProduct Manager\n\nSkills\nB2B SaaS, SQL").skills).toEqual(["B2B SaaS", "SQL"]);
  });
  it("never takes a contact line for a role or skill", () => {
    const s = cvSignals("Synthetic Person\n\nSkills\nSQL, lead@example.test, +91 90000 00000, www.example.test\n");
    expect(s).toMatchObject({ roles: [], skills: ["SQL"] });
  });
});

describe("scoreCandidate", () => {
  const s = { roles: ["Product Manager"], skills: ["SQL"], city: "Bengaluru" };
  it("ranks the same role nearby above a related or far one, and says what to check", () => {
    const near = scoreCandidate(job(1), s)!;
    const abroad = scoreCandidate(job(2, { location: "Remote - US", workplace: "remote" }), s)!;
    const other = scoreCandidate(job(3, { location: "Mumbai" }), s)!;
    const related = scoreCandidate(job(4, { title: "Product Marketing Manager" }), s)!;
    expect(near.score).toBeGreaterThan(abroad.score);
    expect(near.score).toBeGreaterThan(related.score);
    expect(abroad.toCheck).toEqual(["Check that they hire from India"]);
    expect(other.toCheck).toEqual(["Not in Bengaluru"]);
  });
  it("drops a different role and an unsafe link", () => {
    expect(scoreCandidate(job(1, { title: "Engineering Manager" }), s)).toBeNull();
    expect(scoreCandidate(job(1, { url: "javascript:alert(1)" }), s)).toBeNull();
  });
});

describe("rateLimiter", () => {
  it("opens again after the window and forgets the address", () => {
    const l = rateLimiter(1, 1000);
    expect(l.take("a", 0)).toBe(0);
    expect(l.take("a", 500)).toBe(1);
    expect(l.take("b", 500)).toBe(0);
    expect(l.take("a", 1001)).toBe(0);
  });
});
