import { describe, expect, it } from "vitest";
import { composeEducation, composeRole, educationFields, groupEducation, groupExperience, roleFields, tidyDate } from "@/lib/profile-display";

const f = (text: string) => ({ kind: "experience" as const, text });

// Invented, in the layout of a real CV: title, then "Employer | City", then the dates; some roles have no lines.
const LINES = [
  "Head of Operations", "Example Apparel Ltd | Delhi, India", "Nov 2018 - Present", "Built the team from 3 to 150 people",
  "Consultant, Admissions Team Sep 2010 - Dec 2010", "Example Business School | Paris, France",
  "Plant Operations", "Example Power S.A. | Athens, Greece", "May 2008 - Jul 2008",
  "Sales & Marketing", "Example Travels Limited | Agra, India", "Sep 2004 - Apr 2006",
];

describe("roles as fields", () => {
  it("finds each role, also when roles follow one another with no lines between", () => {
    const groups = groupExperience(LINES.map(f));
    expect(groups.map((g) => roleFields(g.head.map((h) => h.text)))).toEqual([
      { title: "Head of Operations", company: "Example Apparel Ltd", city: "Delhi, India", from: "Nov 2018", to: "" },
      { title: "Consultant, Admissions Team", company: "Example Business School", city: "Paris, France", from: "Sep 2010", to: "Dec 2010" },
      { title: "Plant Operations", company: "Example Power S.A.", city: "Athens, Greece", from: "May 2008", to: "Jul 2008" },
      { title: "Sales & Marketing", company: "Example Travels Limited", city: "Agra, India", from: "Sep 2004", to: "Apr 2006" },
    ]);
    expect(groups[0].lines.map((l) => l.text)).toEqual(["Built the team from 3 to 150 people"]);
  });

  it("reads the one-line form too", () => {
    expect(roleFields(["Senior Product Manager, Lumen Payments, Bengaluru, Jan 2021 - Present"]))
      .toEqual({ title: "Senior Product Manager", company: "Lumen Payments", city: "Bengaluru", from: "Jan 2021", to: "" });
  });

  it("writes fields back as lines every reader groups the same way, title commas included", () => {
    const roles = [
      { title: "Consultant, Admissions Team", company: "Example Business School", city: "Paris, France", from: "Sep 2010", to: "Dec 2010" },
      { title: "Founder", company: "Example Co", city: "", from: "2019", to: "" },
    ];
    const lines = [...composeRole(roles[0]), "Ran admissions events", ...composeRole(roles[1])];
    expect(lines.slice(0, 3)).toEqual(["Consultant, Admissions Team", "Example Business School | Paris, France", "Sep 2010 - Dec 2010"]);
    const groups = groupExperience(lines.map(f));
    expect(groups.map((g) => roleFields(g.head.map((h) => h.text)))).toEqual(roles);
    expect(groups[0].lines.map((l) => l.text)).toEqual(["Ran admissions events"]);
    expect(groups[1].role).toMatchObject({ title: "Founder", where: "Example Co", dates: "2019 to now" });
  });

  it("tidies dates and refuses what is not a month and year", () => {
    expect(tidyDate("september 2010")).toBe("Sep 2010");
    expect(tidyDate("Sep. 2010")).toBe("Sep 2010");
    expect(tidyDate("2010")).toBe("2010");
    expect(tidyDate("Smarch 2010")).toBe("");
    expect(tidyDate("last year")).toBe("");
  });
});

describe("education as entries", () => {
  it("pairs each school with its degree, keeps an entry's own dates, and gives dates on their own lines to the rest in order", () => {
    const got = groupEducation([
      "Example Business School, NTU, Singapore", "Master of Business Administration (MBA), Finance and Strategy",
      "Example Business School, Paris", "MSc in Management, Finance",
      "Example University", "Bachelors in Engineering (B.E), Production Engineering (2006 - 2010)",
      "2012 - 2013", "2010 - 2012",
    ]);
    expect(got).toEqual([
      { text: "Example Business School, NTU, Singapore", sub: "Master of Business Administration (MBA), Finance and Strategy", dates: "2012 to 2013" },
      { text: "Example Business School, Paris", sub: "MSc in Management, Finance", dates: "2010 to 2012" },
      { text: "Example University", sub: "Bachelors in Engineering (B.E), Production Engineering", dates: "2006 to 2010" },
    ]);
    expect(educationFields(got[0])).toEqual({ institution: "Example Business School, NTU, Singapore", qualification: "Master of Business Administration (MBA), Finance and Strategy", from: "2012", to: "2013" });
  });

  it("reads one-line entries and writes fields back as one line", () => {
    const [e] = groupEducation(["MBA, Indian Institute of Management Kozhikode, 2015 - 2017"]);
    const fields = educationFields(e);
    expect(fields).toEqual({ institution: "Indian Institute of Management Kozhikode", qualification: "MBA", from: "2015", to: "2017" });
    expect(composeEducation(fields)).toBe("MBA, Indian Institute of Management Kozhikode, 2015 - 2017");
    expect(groupEducation([composeEducation(fields)])).toEqual([e]);
  });
});

describe("a line about the employer inside a heading", () => {
  it("keeps the role apart, with the line under it", () => {
    const groups = groupExperience([
      "Partner", "Example Digital | Delhi, India", "Aug 2016 - Dec 2019", "Built web shops for D2C brands",
      "Global Director - Merchandising & Product", "Example Academies | Delhi, India",
      "Example Academies is a social enterprise running low-cost schools in the K12 space.",
      "Feb 2017 – Mar 2019", "Responsible for end-to-end sourcing and merchandise planning.",
    ].map(f));
    expect(groups.map((g) => roleFields(g.head.map((h) => h.text)))).toEqual([
      { title: "Partner", company: "Example Digital", city: "Delhi, India", from: "Aug 2016", to: "Dec 2019" },
      { title: "Global Director - Merchandising & Product", company: "Example Academies", city: "Delhi, India", from: "Feb 2017", to: "Mar 2019" },
    ]);
    expect(groups[1].lines.map((l) => l.text)).toEqual([
      "Example Academies is a social enterprise running low-cost schools in the K12 space.", "Responsible for end-to-end sourcing and merchandise planning.",
    ]);
  });
});
