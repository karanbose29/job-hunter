import { readFileSync } from "node:fs";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { groupExperience } from "@/lib/profile-display";
import { cleanText, DOC_MIME, DOCX_MIME, ODT_MIME, PDF_MIME, RTF_MIME, TEXT_MIME, draftProfileFromText, extractCvText, inspectCv, inspectDoc, inspectOdt, pdfPageText, rtfText, sniffCvType, tidyLine, yearsFromRanges } from "@/lib/cv/parse";

const text = readFileSync("fixtures/synthetic-cv.txt", "utf8");
const now = new Date("2026-12-10");

describe("CV drafting", () => {
  it("drafts contact details, skills and facts from CV text", () => {
    const { data } = draftProfileFromText(text, now);
    expect(data.full_name).toBe("Asha Rao");
    expect(data.headline).toBe("Senior Product Manager");
    expect(data.email).toBe("asha.rao@example.com");
    expect(data.location).toBe("Bengaluru");
    expect(data.skills).toContain("SQL");
    expect(data.facts.map((f) => f.id)).toEqual(data.facts.map((_, i) => `F${i + 1}`));
    expect(data.facts.some((f) => f.kind === "experience" && f.text.includes("9 days to 4 days"))).toBe(true);
    expect(data.facts.some((f) => f.kind === "education" && f.text.startsWith("MBA"))).toBe(true);
  });

  it("adds up experience from date ranges without double counting overlaps", () => {
    expect(draftProfileFromText(text, now).data.years_experience).toBe(9.5);
    expect(yearsFromRanges("Jan 2020 - Dec 2021\nJun 2021 - Dec 2022", now)).toBe(3);
  });

  /** An invented CV laid out like many real ones: headings in capitals, lists split by bars, lines wrapped at the page edge. */
  const CAPS = [
    "ROHAN DESAI",
    "SERVICE OPERATIONS | CUSTOMER SUPPORT | PROCESS DESIGN",
    "Pune, Maharashtra | 90000 00000 | rohan.desai@example.com",
    "EXECUTIVE PROFILE",
    "Operations lead with experience in support centres, working on service quality, staffing plans, reporting and day-to-day team",
    "coaching.",
    "KEY BUSINESS IMPACT",
    "22 Team Members | 94% On-time Replies",
    "PROFESSIONAL EXPERIENCE",
    "JUNIPER LANE SERVICES | Pune TEAM LEADER | Mar 2023 – Present",
    "SERVICE DELIVERY | TEAM COACHING",
    "• Run daily support for a 22 person team, with ownership of quality reviews, staffing, customer escalations, productivity,",
    "KPI reporting and training plans.",
    "• Cut late replies by 12% with a new triage rota",
    "BLUEFINCH CARE | Pune SUPPORT EXECUTIVE | Jun 2019 – Feb 2023",
    "• Answered customer requests by phone and chat",
    "CORE LEADERSHIP CAPABILITIES",
    "Service Delivery | Workforce Planning | Root Cause Analysis | Escalation Handling | Quality Reviews | Vendor Management | Change",
    "Management | Reporting | KPI &",
    "SLA Governance",
    "TECHNOLOGY & DIGITAL OPERATIONS",
    "CRM: Salesforce | Zoho CRM",
    "BI & Productivity: Power BI | Excel",
    "EDUCATION",
    "B.COM, 2019 | EXAMPLE COLLEGE OF COMMERCE",
  ].join("\n");

  it("reads skills, summary and impact under headings worded in other ways", () => {
    const { data, warnings } = draftProfileFromText(CAPS, now);
    expect(data.skills).toEqual([
      "Service Delivery", "Workforce Planning", "Root Cause Analysis", "Escalation Handling", "Quality Reviews", "Vendor Management",
      "Change Management", "Reporting", "KPI & SLA Governance", "Salesforce", "Zoho CRM", "Power BI", "Excel",
    ]);
    expect(data.facts.map((f) => `${f.kind}: ${f.text}`)).toEqual([
      "summary: Operations lead with experience in support centres, working on service quality, staffing plans, reporting and day-to-day team coaching.",
      "experience: JUNIPER LANE SERVICES | Pune TEAM LEADER | Mar 2023 – Present",
      "experience: SERVICE DELIVERY | TEAM COACHING",
      "experience: Run daily support for a 22 person team, with ownership of quality reviews, staffing, customer escalations, productivity, KPI reporting and training plans.",
      "experience: Cut late replies by 12% with a new triage rota",
      "experience: BLUEFINCH CARE | Pune SUPPORT EXECUTIVE | Jun 2019 – Feb 2023",
      "experience: Answered customer requests by phone and chat",
      "achievement: 22 Team Members | 94% On-time Replies",
      "education: B.COM, 2019 | EXAMPLE COLLEGE OF COMMERCE",
    ]);
    expect(warnings.join(" ")).not.toMatch(/skills|heading/);
  });

  const cv = (...body: string[]) => ["Rohan Desai", "Support Lead", "rohan.desai@example.com", ...body].join("\n");
  const read = (...body: string[]) => draftProfileFromText(cv(...body), now);

  it.each(["Technical Skills & Tools", "Areas of Expertise", "SKILL SET", "Key Strengths", "Professional Competencies:", "Tools and Technologies", "IT Skills"])("takes %s as a skills heading", (h) => {
    expect(read("Experience", "Support Lead, Juniper Lane, Jan 2020 - Present", "• Ran support", h, "Excel, Jira").data.skills).toEqual(["Excel", "Jira"]);
  });

  it("does not take job titles, companies or parts of a job for headings", () => {
    const { data, warnings } = read("Experience", "BLUEFINCH TECHNOLOGIES", "Technology Lead", "Jan 2021 - Present", "Key Achievements", "• Cut costs by 10%", "Customer Experience Manager", "Oakmere Digital", "Jan 2018 - Dec 2020", "• Ran surveys", "Skills", "Excel");
    expect(data.skills).toEqual(["Excel"]);
    expect(data.facts.every((f) => f.kind === "experience")).toBe(true);
    expect(data.facts).toHaveLength(9);
    expect(data.years_experience).toBe(9);
    expect(warnings.join(" ")).not.toMatch(/heading/);
  });

  it("goes back to the next job after tools listed inside one", () => {
    const { data } = read("Experience", "Support Lead, Juniper Lane, Jan 2021 - Present", "• Ran support", "Tools and Technologies", "Jira, Excel", "Bluefinch Care, Pune", "Jan 2019 - Dec 2020", "• Answered calls");
    expect(data.skills).toEqual(["Jira", "Excel"]);
    expect(data.facts.map((f) => f.text)).toEqual(["Support Lead, Juniper Lane, Jan 2021 - Present", "Ran support", "Bluefinch Care, Pune", "Jan 2019 - Dec 2020", "Answered calls"]);
  });

  it("names a heading it cannot place, and keeps the lines under it", () => {
    const { data, warnings } = read("WHY HIRE ME", "I have run three support centres from scratch.", "Skills", "Excel");
    expect(warnings.join(" ")).toMatch(/did not recognise the heading "WHY HIRE ME"/);
    expect(data.facts.map((f) => f.text)).toEqual(["I have run three support centres from scratch."]);
  });

  it("keeps short skill lines apart", () => {
    expect(read("Skills", "SQL, Python", "Excel, Tableau", "Root cause analysis").data.skills).toEqual(["SQL", "Python", "Excel", "Tableau", "Root cause analysis"]);
  });

  /** Invented, in a common Word layout: "Title <tab> dates" with only the employer's name below, then projects. */
  const longSummary = `Facilities coordinator with 6.4 years of experience in office services. ${"Plans moves and keeps suppliers on schedule across several sites. ".repeat(9)}Careful with budgets and calm with visitors.`;
  const ROLE_FIRST = [
    "NILA VARGHESE", "Facilities Coordinator", "India | nila@example.com | +91 90000 00000",
    "PROFESSIONAL SUMMARY", longSummary,
    "PROFESSIONAL EXPERIENCE",
    "Senior Facilities Coordinator (Site Services Associate / Workplace Support Lead)\tAug 2022 – Present", "Pebble Lane Inc.",
    "Suppliers: Run weekly reviews with cleaning and security suppliers.",
    "Office Assistant / Team Leader\tJul 2020 – Jul 2022", "Quillfern",
    "Managed front desk rotas for two floors.",
    "KEY PROJECTS & INITIATIVES", "Desk Move: Planned a move of 80 desks over one weekend.",
    "EDUCATION & CERTIFICATION", "BBA, Example College of Commerce\t2017 – 2020", "Fire Safety Officer Course\t2021",
  ].join("\n");

  it("reads roles with only the employer's name on the next line, and keeps projects and education apart", () => {
    const { data, warnings } = draftProfileFromText(ROLE_FIRST, now);
    expect(groupExperience(data.facts).map((g) => [g.role?.title, g.role?.where, g.role?.dates, g.lines.length])).toEqual([
      ["Senior Facilities Coordinator (Site Services Associate / Workplace Support Lead)", "Pebble Lane Inc.", "Aug 2022 to now", 1],
      ["Office Assistant / Team Leader", "Quillfern", "Jul 2020 to Jul 2022", 1],
      ["Key projects", "", "", 1],
    ]);
    expect(data.facts.filter((f) => f.kind === "education")).toHaveLength(2);
    expect(data.years_experience).toBe(6.4);
    expect(warnings.some((w) => /years/i.test(w))).toBe(false);
  });

  it("keeps all of a long summary, cut only between sentences", () => {
    const parts = draftProfileFromText(ROLE_FIRST, now).data.facts.filter((f) => f.kind === "summary").map((f) => f.text);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((p) => p.length <= 600 && p.endsWith("."))).toBe(true);
    expect(parts.join(" ")).toBe(longSummary);
  });

  it("points out when the CV's stated years and its dates disagree", () => {
    const { data, warnings } = draftProfileFromText(ROLE_FIRST.replace("6.4 years", "12 years"), now);
    expect(data.years_experience).toBe(6.5);
    expect(warnings.join(" ")).toContain("Your CV says 12 years");
  });

  it("leaves unknowns empty and warns instead of guessing", () => {
    const { data, warnings } = draftProfileFromText("lorem ipsum dolor sit amet consectetur adipiscing elit sed do", now);
    expect(data.years_experience).toBeNull();
    expect(data.full_name).toBe("");
    expect(warnings.join(" ")).toMatch(/name/);
  });
});

describe("CV files", () => {
  it("sniffs real file types from bytes", () => {
    expect(sniffCvType(readFileSync("fixtures/synthetic-cv.pdf"))).toBe(PDF_MIME);
    expect(sniffCvType(readFileSync("fixtures/synthetic-cv.docx"))).toBe(DOCX_MIME);
    expect(sniffCvType(readFileSync("fixtures/synthetic-cv.doc"))).toBe(DOC_MIME);
    expect(sniffCvType(readFileSync("fixtures/synthetic-cv.odt"))).toBe(ODT_MIME);
    expect(sniffCvType(readFileSync("fixtures/synthetic-cv.rtf"))).toBe(RTF_MIME);
    expect(sniffCvType(readFileSync("fixtures/synthetic-cv.txt"))).toBe(TEXT_MIME);
    // A program file (contains zero bytes), an image, and a zip that is neither Word nor OpenDocument.
    expect(sniffCvType(new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]))).toBeNull();
    expect(sniffCvType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]))).toBeNull();
    expect(sniffCvType(zipSync({ "hello.txt": strToU8("hi") }))).toBeNull();
    // Text that is not valid UTF-8 (e.g. a binary file with no zero bytes) is not treated as plain text.
    expect(sniffCvType(new Uint8Array([0xff, 0xfe, 0xc3, 0x28, 0x41, 0x42]))).toBeNull();
  });

  it("extracts text from every supported format", async () => {
    const files = [
      ["fixtures/synthetic-cv.pdf", PDF_MIME], ["fixtures/synthetic-cv.docx", DOCX_MIME], ["fixtures/synthetic-cv.doc", DOC_MIME],
      ["fixtures/synthetic-cv.odt", ODT_MIME], ["fixtures/synthetic-cv.rtf", RTF_MIME], ["fixtures/synthetic-cv.txt", TEXT_MIME],
    ] as const;
    for (const [file, mime] of files) {
      const out = await extractCvText(new Uint8Array(readFileSync(file)), mime);
      expect(out.status, file).toBe("parsed");
      expect(out.text, file).toContain("Lumen Payments");
      expect(out.text, file).not.toMatch(/\\rtf|cocoa|<text:|\{|\}/);
    }
  });

  it("rejoins words a fixed-width PDF wrapped mid-word at the right margin", async () => {
    // The fixture was printed from plain text by cupsfilter, which wraps at a fixed column
    // even inside a word ("engi" / "neering", "flo" / "w", "Paymen" / "ts").
    const out = await extractCvText(new Uint8Array(readFileSync("fixtures/synthetic-cv.pdf")), PDF_MIME);
    expect(out.status).toBe("parsed");
    expect(out.text).toContain("engineering, design and sales.");
    expect(out.text).toContain("self-serve KYC flow");
    expect(out.text).toContain("Stakeholder management, Payments, B2B SaaS, Jira");
    // A wrap that fell on a space stays a line break; the profile rules join it with a space.
    expect(out.text).toContain("from 9 days to 4\ndays");

    const { data } = draftProfileFromText(out.text, new Date("2026-01-01"));
    expect(data.skills).toContain("Payments");
    expect(data.skills).not.toContain("Paymen");
    expect(data.skills).not.toContain("ts");
    const facts = data.facts.map((f) => f.text);
    expect(facts).toContain("Product manager with B2B SaaS and payments experience, working closely with engineering, design and sales.");
    expect(facts).toContain("Worked with a team of 8 engineers and 2 designers to ship a self-serve KYC flow");
    expect(facts).toContain("Owned the merchant onboarding roadmap and cut onboarding time from 9 days to 4 days");
    // Same profile as the plain-text source the PDF was printed from.
    const fromTxt = draftProfileFromText(readFileSync("fixtures/synthetic-cv.txt", "utf8"), new Date("2026-01-01")).data;
    expect(data.skills).toEqual(fromTxt.skills);
    expect(facts).toEqual(fromTxt.facts.map((f) => f.text));
  });

  it("leaves line breaks alone in PDFs set in a proportional font", () => {
    // Justified text in a proportional font: lines end flush at the margin, but the breaks
    // fall between words, so they must not be glued together.
    const line = (words: string[], y: number, eol = true) => {
      let x = 72;
      return words.flatMap((w, i) => {
        const width = [...w].reduce((s, c) => s + (/[mw]/.test(c) ? 9 : /[il.,]/.test(c) ? 3 : 6), 0);
        const last = i === words.length - 1;
        const word = { str: w, transform: [12, 0, 0, 12, x, y], width, hasEOL: eol && last };
        x += width + 4;
        return last ? [word] : [word, { str: " ", transform: [12, 0, 0, 12, x - 4, y], width: 0.5, hasEOL: false }];
      });
    };
    const items = [
      ...line(["Led", "the", "payments", "team", "and", "worked", "with"], 700),
      ...line(["design", "and", "sales", "on", "a", "new", "onboarding", "flow"], 686),
      ...line(["across", "markets", "in", "India", "and", "beyond."], 672, false),
    ];
    expect(pdfPageText(items, 612)).toBe(
      "Led the payments team and worked with\ndesign and sales on a new onboarding flow\nacross markets in India and beyond.",
    );
  });

  it("reports corrupt files as failed, not as an empty profile", async () => {
    const out = await extractCvText(new TextEncoder().encode("%PDF-1.4 garbage"), PDF_MIME);
    expect(out.status).not.toBe("parsed");
  });
});

describe("Word file inspection (JH-11)", () => {
  it("accepts a plain .docx and rejects macros, embedded objects and non-Word archives", async () => {
    const { zipSync, strToU8 } = await import("fflate");
    const { inspectDocx } = await import("@/lib/cv/parse");
    expect(inspectDocx(new Uint8Array(readFileSync("fixtures/synthetic-cv.docx")))).toBeNull();
    const base = { "[Content_Types].xml": strToU8("<Types/>"), "word/document.xml": strToU8("<w:document/>") };
    expect(inspectDocx(zipSync({ ...base, "word/vbaProject.bin": strToU8("x") }))).toMatch(/macros/);
    expect(inspectDocx(zipSync({ ...base, "word/embeddings/oleObject1.bin": strToU8("x") }))).toMatch(/embedded/);
    expect(inspectDocx(zipSync({ "hello.txt": strToU8("hi") }))).toMatch(/not a Word/);
    expect(inspectDocx(new TextEncoder().encode("PK\u0003\u0004 broken"))).toMatch(/not a valid/);
  });
});

describe("other formats: safety checks", () => {
  it("rejects .odt files with macros or embedded objects", () => {
    const base = { mimetype: strToU8("application/vnd.oasis.opendocument.text"), "content.xml": strToU8("<office:document-content/>") };
    expect(inspectOdt(new Uint8Array(readFileSync("fixtures/synthetic-cv.odt")))).toBeNull();
    expect(inspectOdt(zipSync({ ...base, "Basic/Standard/Module1.xml": strToU8("x") }))).toMatch(/macros/);
    expect(inspectOdt(zipSync({ ...base, "Object 1/content.xml": strToU8("x") }))).toMatch(/embedded/);
  });

  it("rejects .doc files that carry macros", () => {
    const doc = new Uint8Array(readFileSync("fixtures/synthetic-cv.doc"));
    expect(inspectDoc(doc)).toBeNull();
    const utf16 = (t: string) => Array.from(t).flatMap((c) => [c.charCodeAt(0), 0]);
    expect(inspectDoc(new Uint8Array([...doc, ...utf16("_VBA_PROJECT")]))).toMatch(/macros/);
    expect(inspectCv(new Uint8Array([...doc, ...utf16("Macros")]), DOC_MIME)).toMatch(/macros/);
  });

  it("reads RTF text, unicode and escapes, and skips pictures and font tables", () => {
    const rtf = String.raw`{\rtf1\ansi{\fonttbl{\f0 Helvetica;}}{\pict\pngblip 89504e47}Priya Shah\par Caf\'e9 \u8364? 5k\par {\*\generator Word;}Line \{braces\}}`;
    const out = rtfText(rtf);
    expect(out).toBe("Priya Shah\nCafé € 5k\nLine {braces}");
  });
});

describe("a CV with no skills section", () => {
  // Invented: a senior CV with only Experience and Education, as many are.
  const senior = [
    "Ravi Menon", "ravi.menon@example.test", "",
    "Experience",
    "Chief Operating Officer, Tidewater Freight, Mumbai, 2019 - Present",
    "Full P&L responsible for a 400-person logistics business",
    "Ran vendor management and procurement across 12 warehouses",
    "\u000e",
    "Head of Operations, Kestrel Ports, Chennai, 2012 - 2019",
    "Led change management for the move to SAP",
    "", "Education", "MBA, Coastal Business School, 2010",
  ].join("\n");

  it("takes the skills its lines name, leaves out the too broad ones, and says so", () => {
    const { data, warnings } = draftProfileFromText(senior, now);
    expect(data.skills).toEqual(expect.arrayContaining(["P&L", "Vendor management", "Change management", "SAP"]));
    for (const broad of ["Procurement", "Logistics", "Operations"]) expect(data.skills).not.toContain(broad);
    expect(warnings.some((w) => /no skills section, so we added the \d+ skills its lines mention/.test(w))).toBe(true);
  });
  it("drops Word's field marks instead of keeping them as lines", () => {
    const { data } = draftProfileFromText(senior, now);
    expect(data.facts.some((f) => /[\u0000-\u0008\u000e-\u001f]/.test(f.text))).toBe(false);
  });
  it("still asks for skills when the lines name none", () => {
    const { data, warnings } = draftProfileFromText("Meera Iyer\n\nExperience\nCaretaker, Sunrise Homes, Pune, 2019 - Present\nLooked after the garden\n", now);
    expect(data.skills).toEqual([]);
    expect(warnings).toContain("No skills section found. Add your key skills.");
  });
});

describe("layouts the nightly replay missed", () => {
  const now = new Date("2026-12-18T00:00:00Z");
  const roles = (text: string) => groupExperience(draftProfileFromText(text, now).data.facts).flatMap((g) => (g.role ? [g.role] : []));

  it("reads table cells split by tabs as one role line", () => {
    expect(tidyLine("Stock Planner\tHarbour Goods Pvt Ltd\tMar 2020 - Present")).toBe("Stock Planner, Harbour Goods Pvt Ltd, Mar 2020 - Present");
    expect(tidyLine("•\tPlanned 40 routes a day")).toBe("• Planned 40 routes a day");
    expect(tidyLine("Tools:\tExcel, SAP")).toBe("Tools: Excel, SAP");
    expect(tidyLine("ana@example.test\t|\t+91 90000 00000")).toBe("ana@example.test | +91 90000 00000");
    expect(roles("Ana Rao\nana@example.test\nExperience\nStock Planner\tHarbour Goods Pvt Ltd\tMar 2020 - Present\n- Planned routes.")).toEqual([
      { title: "Stock Planner", where: "Harbour Goods Pvt Ltd", dates: "Mar 2020 to now" },
    ]);
  });

  it("keeps old Word table cell marks apart", () => {
    expect(cleanText("Buyer, Kestrel Mills\x07Jan 2019 - Present\x07")).toBe("Buyer, Kestrel Mills\tJan 2019 - Present\t");
    expect(roles("Ana Rao\r\nana@example.test\r\nExperience\x07\r\nBuyer, Kestrel Mills\x07Jan 2019 - Present\x07\r\n- Bought cotton.")).toEqual([
      { title: "Buyer", where: "Kestrel Mills", dates: "Jan 2019 to now" },
    ]);
  });

  it("reads MM/YYYY dates as a role's dates", () => {
    expect(roles("Ana Rao\nana@example.test\nWork History\nBuyer, Kestrel Mills\n04/2019 - present\n- Bought cotton.\nPlanner, Wren Foods\n01/2016 - 03/2019")).toEqual([
      { title: "Buyer, Kestrel Mills", where: "", dates: "04/2019 to now" },
      { title: "Planner, Wren Foods", where: "", dates: "01/2016 to 03/2019" },
    ]);
  });

  it("finds the jobs in a CV with no headings", () => {
    const { data, warnings } = draftProfileFromText([
      "Ana Rao", "Plant Head", "ana@example.test | +91 90000 00000",
      "Runs food plants.",
      "Plant Head, Kestrel Foods, 2018 - Present", "- Ran 2 plants.",
      "Production Manager, Wren Mills, 2012 - 2018",
      "B.Tech, Synthetic Institute of Technology, 2012",
    ].join("\n"), now);
    expect(data.full_name).toBe("Ana Rao");
    expect(data.headline).toBe("Plant Head");
    expect(data.facts.map((x) => [x.kind, x.text])).toEqual([
      ["summary", "Runs food plants."],
      ["experience", "Plant Head, Kestrel Foods, 2018 - Present"],
      ["experience", "Ran 2 plants."],
      ["experience", "Production Manager, Wren Mills, 2012 - 2018"],
      ["education", "B.Tech, Synthetic Institute of Technology, 2012"],
    ]);
    expect(data.years_experience).toBe(15);
    expect(warnings).not.toContain("No experience section found. Add your roles manually.");
  });
});
