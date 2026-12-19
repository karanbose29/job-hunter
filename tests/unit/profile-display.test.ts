import { describe, expect, it } from "vitest";
import { describeRole, groupEducation, groupExperience, isRoleLine, sectionOf, splitRoleLine, splitTrailingDates } from "@/lib/profile-display";

const f = (kind: "experience" | "achievement" | "education" | "summary", text: string) => ({ kind, text });

describe("profile display grouping", () => {
  it("recognises role lines and splits them", () => {
    expect(isRoleLine("Senior Product Manager, Lumen Payments, Bengaluru, Jan 2021 - Present")).toBe(true);
    expect(splitRoleLine("Senior Product Manager, Lumen Payments, Bengaluru, Jan 2021 - Present"))
      .toEqual({ title: "Senior Product Manager", where: "Lumen Payments, Bengaluru", dates: "Jan 2021 to now" });
    expect(splitRoleLine("Product Analyst, Northwind Retail, Mumbai, Jul 2017 – Dec 2020").dates).toBe("Jul 2017 to Dec 2020");
  });

  it("does not treat achievements with numbers or years as role lines", () => {
    expect(isRoleLine("Ran A/B tests on checkout that increased conversion by 3%")).toBe(false);
    expect(isRoleLine("Built the strategy, approved by the board in March 2023")).toBe(false);
    expect(isRoleLine("Grew sign-ups by 60%, from 2019 to 2021")).toBe(false); // one comma only
  });

  it("groups lines under the role above them and keeps order", () => {
    const facts = [
      f("summary", "Product manager"),
      f("experience", "Senior PM, Lumen, Bengaluru, 2021 - now"),
      f("experience", "Owned onboarding"),
      f("achievement", "Cut onboarding from 9 to 4 days"),
      f("education", "MBA, IIM Kozhikode, 2015 - 2017"),
      f("experience", "Analyst, Northwind, Mumbai, 2017 - 2020"),
      f("experience", "Built dashboards"),
    ];
    const g = groupExperience(facts);
    expect(g.map((x) => [x.head.map((h) => h.text).join(" / ") || null, x.lines.map((l) => l.text)])).toEqual([
      ["Senior PM, Lumen, Bengaluru, 2021 - now", ["Owned onboarding", "Cut onboarding from 9 to 4 days"]],
      ["Analyst, Northwind, Mumbai, 2017 - 2020", ["Built dashboards"]],
    ]);
  });

  it("falls back to a headless group when no role line is found", () => {
    const g = groupExperience([f("experience", "Grew organic sign-ups by 60%"), f("experience", "Ran paid search")]);
    expect(g).toHaveLength(1);
    expect(g[0].head).toEqual([]);
    expect(g[0].role).toBeNull();
    expect(g[0].lines).toHaveLength(2);
  });

  it("splits trailing dates from education lines", () => {
    expect(splitTrailingDates("MBA, Indian Institute of Management Kozhikode, 2015 - 2017"))
      .toEqual({ text: "MBA, Indian Institute of Management Kozhikode", dates: "2015 to 2017" });
    expect(splitTrailingDates("Certified Supply Chain Professional (CSCP), 2019")).toEqual({ text: "Certified Supply Chain Professional (CSCP)", dates: "2019" });
    expect(splitTrailingDates("BBA, Symbiosis, Pune")).toEqual({ text: "BBA, Symbiosis, Pune", dates: "" });
  });

  it("maps fact kinds to page sections", () => {
    expect(sectionOf("achievement")).toBe("experience");
    expect(sectionOf("certification")).toBe("education");
    expect(sectionOf("skill")).toBe("skills");
  });

  // A made-up CV in the "title, then employer | city, then dates" layout many CVs use.
  const layout = [
    "Head of Operations",
    "Kestrel Foods | Pune, India Mar 2022 - Present",
    "Ran three plants and a team of 120",
    "Cut waste by 18% in two years by changing the shift handover",
    "Operations Manager",
    "Harbour Logistics | Chennai, India",
    "Jun 2018 – Feb 2022",
    "Opened two warehouses",
    "Planning Analyst Jan 2015 - May 2018",
    "Orchid Textiles | Surat, India",
    "Built the weekly demand plan",
    "Consultant, Strategy Team Jul 2013 - Dec 2014",
    "Lark Advisory | Mumbai, India",
  ].map((t) => f("experience", t));

  it("groups roles whose heading spans two or three lines", () => {
    const g = groupExperience(layout);
    expect(g.map((x) => x.role)).toEqual([
      { title: "Head of Operations", where: "Kestrel Foods, Pune, India", dates: "Mar 2022 to now" },
      { title: "Operations Manager", where: "Harbour Logistics, Chennai, India", dates: "Jun 2018 to Feb 2022" },
      { title: "Planning Analyst", where: "Orchid Textiles, Surat, India", dates: "Jan 2015 to May 2018" },
      { title: "Consultant, Strategy Team", where: "Lark Advisory, Mumbai, India", dates: "Jul 2013 to Dec 2014" },
    ]);
    expect(g.map((x) => x.lines.length)).toEqual([2, 1, 1, 0]);
    expect(g.flatMap((x) => [...x.head, ...x.lines])).toHaveLength(layout.length); // nothing lost or repeated
  });

  it("reads a single pipe-separated heading", () => {
    expect(describeRole(["Product Lead | Fernway | Remote | 2020 - 2023"])).toEqual({ title: "Product Lead", where: "Fernway, Remote", dates: "2020 to 2023" });
  });

  it("does not take a sentence with dates and no employer line as a heading", () => {
    const g = groupExperience([f("experience", "Grew sign-ups by 60%, from 2019 to 2021"), f("experience", "Ran paid search")]);
    expect(g).toHaveLength(1);
    expect(g[0].role).toBeNull();
  });

  it("reads an employer-first heading, and does not take a line of work for an employer", () => {
    const g = groupExperience(["Quillfern 2019 - 2021", "Office Manager", "Ran the front desk"].map((t) => f("experience", t)));
    expect(g.map((x) => [x.role?.title, x.role?.where, x.lines.length])).toEqual([["Office Manager", "Quillfern", 1]]);
    const none = groupExperience(["Office Manager 2019 - 2021", "Managed rotas for two floors"].map((t) => f("experience", t)));
    expect(none[0].lines).toHaveLength(2);
  });

  it("pairs education lines with dates listed separately", () => {
    expect(groupEducation(["Coastal Institute of Management", "MBA, Operations", "State Engineering College", "B.E., Mechanical", "2012 - 2014", "2008 - 2012"])).toEqual([
      { text: "Coastal Institute of Management", sub: "MBA, Operations", dates: "2012 to 2014" },
      { text: "State Engineering College", sub: "B.E., Mechanical", dates: "2008 to 2012" },
    ]);
    expect(groupEducation(["MBA, Coastal Institute, 2012 - 2014", "Six Sigma Green Belt"])).toEqual([
      { text: "MBA, Coastal Institute", sub: "", dates: "2012 to 2014" },
      { text: "Six Sigma Green Belt", sub: "", dates: "" },
    ]);
  });
});

describe("numeric month dates", () => {
  it("reads 03/2020 like Mar 2020", () => {
    expect(describeRole(["UX Designer, Spree Mobility GmbH", "03/2020 - present"]).dates).toBe("03/2020 to now");
    expect(groupExperience([f("experience", "Analyst, Wren Foods"), f("experience", "9/2017 - 02/2020")])[0].role?.dates).toBe("9/2017 to 02/2020");
    // No month 13: only the years are dates.
    expect(splitRoleLine("Analyst, Wren Foods, Leeds, 13/2017 - 2020").dates).toBe("2017 to 2020");
  });
});
