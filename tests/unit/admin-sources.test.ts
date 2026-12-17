import { describe, expect, it } from "vitest";
import { filterCatalog, healthText, readSourceFilter, readSources, sourceTotals, type CatalogRow } from "@/lib/admin-sources";
import { describeLog } from "@/lib/admin-log";

const row = (o: Partial<CatalogRow>): CatalogRow => ({
  id: "1", provider: "greenhouse", board: "acme", company: "Acme", active: true, created_at: "2026-12-01T00:00:00Z",
  last_checked_at: "2026-12-17T03:00:00Z", last_status: "ok", last_error: null, last_found: 3, fail_streak: 0, checking: false, open_jobs: 3, ...o,
});
const rows = [
  row({ id: "a", company: "Acme", provider: "greenhouse" }),
  row({ id: "b", company: "Bolt", board: "bolt", provider: "lever", last_status: "failed", last_error: "Board answered 500", fail_streak: 3 }),
  row({ id: "c", company: "Cove", board: "cove", provider: "ashby", active: false }),
  row({ id: "d", company: "Dune", board: "dune-hq", provider: "smartrecruiters", last_status: "not_found", fail_streak: 1 }),
];

describe("filterCatalog", () => {
  const ids = (f: Parameters<typeof filterCatalog>[1], q = "") => filterCatalog(rows, f, q).map((r) => r.id);
  it("filters by provider, failing and paused", () => {
    expect(ids("all")).toEqual(["a", "b", "c", "d"]);
    expect(ids("lever")).toEqual(["b"]);
    expect(ids("smartrecruiters")).toEqual(["d"]);
    expect(ids("failing")).toEqual(["b", "d"]);
    expect(ids("paused")).toEqual(["c"]);
    expect(ids("feeds")).toEqual([]);
  });
  it("searches company and board names", () => {
    expect(ids("all", "HQ")).toEqual(["d"]);
    expect(ids("failing", "bol")).toEqual(["b"]);
  });
  it("reads unknown filters as all", () => {
    expect(readSourceFilter("nope")).toBe("all");
    expect(readSourceFilter("failing")).toBe("failing");
  });
});

describe("healthText", () => {
  it("says how a company is doing, with failures in a row", () => {
    expect(healthText(rows[0])).toBe("OK");
    expect(healthText(rows[1])).toBe("Could not read, 3 times in a row");
    expect(healthText(rows[2])).toBe("Paused");
    expect(healthText(rows[3])).toBe("Board not found");
    expect(healthText(row({ last_checked_at: null, last_status: null }))).toBe("Not read yet");
    expect(healthText(row({ checking: true }))).toBe("Being read now");
  });
});

describe("readSources and totals", () => {
  it("drops malformed rows, turns counts into numbers, and sums up", () => {
    const s = readSources({
      catalog: [...rows, { id: "x", provider: "workday" }, null], open_jobs: "12",
      followed: [{ provider: "lever", board: "zed", company: "Zed", followers: "2", failing: 0, in_catalog: false }, { provider: "rss" }],
      channels: [{ url: "https://weworkremotely.com/categories/remote-product-jobs.rss", followers: 4, failing: 1 }],
      own_feeds: { feeds: 3, people: 2, failing: 1 },
    });
    expect(s.catalog.map((c) => c.id)).toEqual(["a", "b", "c", "d"]);
    expect(s.followed).toHaveLength(1);
    expect(s.followed[0].followers).toBe(2);
    expect(sourceTotals(s)).toEqual({ companies: 4, active: 3, failing: 2, openJobs: 12, followedBoards: 1, feeds: 7, lastRead: "2026-12-17T03:00:00Z" });
    expect(readSources(null)).toEqual({ catalog: [], open_jobs: 0, followed: [], channels: [], own_feeds: { feeds: 0, people: 0, failing: 0 } });
  });
});

describe("change log lines", () => {
  const base = { at: "", amount: null, admin_email: null, target_email: null, target_name: null };
  it("describes source changes", () => {
    expect(describeLog({ ...base, action: "catalog_add", detail: "Acme (lever)" })).toBe("Added Acme (lever) to Job Hunter's company list");
    expect(describeLog({ ...base, action: "catalog_pause", detail: "Acme" })).toBe("Paused reading Acme");
    expect(describeLog({ ...base, action: "catalog_resume", detail: "Acme" })).toBe("Resumed reading Acme");
    expect(describeLog({ ...base, action: "catalog_sync", detail: "Acme" })).toBe("Read Acme's board now");
  });
});
