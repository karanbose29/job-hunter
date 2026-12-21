import { describe, expect, it } from "vitest";
import { bulkQuestion, bulkResult, filterChips, pageCount, pageList, rangeText, readView, viewHref, type Facets } from "@/lib/admin-people";
import { describeLog, type LogRow } from "@/lib/admin-log";

const facets: Facets = { batches: [], sources: [], locations: [{ value: "pune", label: "Pune", n: 3 }], roles: [] };

describe("admin people view in the link", () => {
  it("falls back to the defaults for anything unknown", () => {
    expect(readView({})).toEqual({ filter: {}, sort: "joined", page: 1, per: 50 });
    expect(readView({ per: "75", sort: "salary", page: "-3", exp: "old", act: "x" })).toEqual({ filter: {}, sort: "joined", page: 1, per: 50 });
  });
  it("reads 25, 50 and 100 per page, filters and sort", () => {
    const v = readView({ per: "100", sort: "runs", page: "3", batch: " Wave 1 ", exp: "3-5", act: "ai", loc: "pune" });
    expect(v).toEqual({ filter: { batch: "Wave 1", exp: "3-5", act: "ai", loc: "pune" }, sort: "runs", page: 3, per: 100 });
    expect(readView({ per: "25" }).per).toBe(25);
  });
  it("writes the link back, leaving out defaults, and round-trips", () => {
    expect(viewHref(readView({}))).toBe("/admin");
    const v = readView({ per: "25", batch: "Wave 1", page: "2" });
    const href = viewHref(v, { user: "abc" });
    expect(href).toBe("/admin?batch=Wave+1&per=25&page=2&user=abc");
    expect(readView(Object.fromEntries(new URLSearchParams(href.split("?")[1])))).toEqual(v);
  });
  it("gives one removable chip per filter, each going back to page 1", () => {
    const chips = filterChips(readView({ batch: "-", loc: "pune", page: "4" }), facets);
    expect(chips.map((c) => c.label)).toEqual(["No folder", "Location: Pune"]);
    expect(chips[0].href).toBe("/admin?loc=pune");
    expect(chips[1].href).toBe("/admin?batch=-");
  });
});

describe("admin paging", () => {
  it("shows the range and page count", () => {
    expect(rangeText(1, 50, 301)).toBe("1–50 of 301");
    expect(rangeText(7, 50, 301)).toBe("301–301 of 301");
    expect(rangeText(1, 25, 0)).toBe("0 of 0");
    expect(pageCount(100, 301)).toBe(4);
    expect(pageCount(50, 0)).toBe(1);
  });
  it("lists first, last and nearby pages with gaps", () => {
    expect(pageList(1, 1)).toEqual([1]);
    expect(pageList(1, 10)).toEqual([1, 2, 3, null, 10]);
    expect(pageList(6, 12)).toEqual([1, null, 4, 5, 6, 7, 8, null, 12]);
    expect(pageList(4, 6)).toEqual([1, 2, 3, 4, 5, 6]);
  });
});

describe("bulk change wording", () => {
  it("asks what it will do, to how many", () => {
    expect(bulkQuestion("runs", 5, "", 2)).toBe("Give 5 Prepare runs to 2 people?");
    expect(bulkQuestion("cv", -1, "", 1)).toBe("Take back 1 free CV build from 1 person?");
    expect(bulkQuestion("batch", 0, "Wave 2", 1200)).toBe('Move 1,200 people to folder "Wave 2"?');
    expect(bulkQuestion("bin", 0, "", 4)).toBe("Move 4 people to the bin?");
    expect(bulkQuestion("batch", 0, "", 3)).toBe("Take 3 people out of their folder?");
  });
  it("says how many got less because of a limit", () => {
    expect(bulkResult("runs", 8, { people: 100, runs: 800, cv: 0, capped: 0 })).toBe("Gave 800 Prepare runs in all to 100 people.");
    expect(bulkResult("cv", -2, { people: 3, runs: 0, cv: -4, capped: 1 }))
      .toBe("Took back 4 free CV builds in all from 3 people. 1 got less than asked, to stay within 0 to 20 extra CV builds.");
  });
  it("logs a bulk change as one line, with its filter and note", () => {
    const row = (action: string, amount: number, detail: object): LogRow =>
      ({ at: "2026-12-17T10:00:00Z", action, amount, admin_email: "boss@example.test", target_email: null, target_name: null, detail: JSON.stringify(detail) });
    expect(describeLog(row("bulk_credits", 100, { runs: 8, cv: 0, note: "Wave 1 thank-you", filter: { batch: "Wave 1" }, got: { capped: 0 } })))
      .toBe('Gave 8 Prepare runs each to 100 people (everyone matching: folder Wave 1) ("Wave 1 thank-you")');
    expect(describeLog(row("bulk_credits", 2, { runs: -5, cv: 0, got: { capped: 1 } }))).toBe("Took back 5 Prepare runs each from 2 people; 1 got less, at a limit");
    expect(describeLog(row("bulk_batch", 3, { batch: "", filter: { loc: "-", search: true } }))).toBe("Took 3 people out of their folder (everyone matching: location none, a search)");
    expect(describeLog({ ...row("batch", 1, {}), detail: "Wave 2", target_email: "a@example.test" })).toBe('Moved a@example.test to folder "Wave 2"');
  });
});

describe("the real or test accounts filter", () => {
  it("is read from the link, shown as a chip, and ignores unknown values", async () => {
    const { readView: rv, filterChips: chips } = await import("@/lib/admin-people");
    const v = rv({ kind: "test" });
    expect(v.filter.kind).toBe("test");
    expect(chips(v, { batches: [], sources: [], locations: [], roles: [] }).map((c) => c.label)).toEqual(["Test accounts"]);
    expect(rv({ kind: "staff" }).filter.kind).toBeUndefined();
  });
});
