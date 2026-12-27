/**
 * Invented CVs the rules are not expected to read well, and ordinary ones with dates that could look
 * like missed jobs. They test when a second read with the AI is offered (src/lib/cv/confidence.ts), and are
 * not part of the reader's own scores. Everything here is made up. Never add a real CV.
 */
export type LabelledCv = { id: string; text: string };
const cv = (id: string, ...lines: string[]): LabelledCv => ({ id, text: lines.join("\n") });
const ASHA = ["Asha Verma", "asha.verma@example.test"];
const JOBS = [
  "Experience", "Program Manager, Lotus Pay", "Apr 2020 - Present", "- Ran 4 launches.",
  "Analyst, Kestrel Lending", "Jul 2016 - Mar 2020", "- Built reports.", "Skills", "SQL, Excel, Tableau",
];

/** Each has jobs the rules miss. */
export const HARD: LabelledCv[] = [
  cv("employer first, no name", "Harbour Stone", "Operations Planner - Store Openings - Mar 2017 – Present Day", "• Opened 12 stores in 3 cities", "planner.ops@example.test"),
  cv("years with an apostrophe", ...ASHA, "Experience", "Program Manager, Lotus Pay, Apr'20 - Present", "- Ran 4 launches.", "Analyst, Kestrel Lending, Jul'16 - Mar'20", "- Built reports.", "Skills", "SQL, Excel"),
  cv("labelled fields", ...ASHA, "Experience", "Company: Lotus Pay", "Designation: Program Manager", "From: April 2020 To: Present", "Role: Ran 4 launches", "Company: Kestrel Lending", "Designation: Analyst", "From: July 2016 To: March 2020", "Skills", "SQL, Excel"),
  cv("unusual headings", ...ASHA, "Where I have worked", "Lotus Pay", "Program Manager", "Apr 2020 - Present", "Ran 4 launches across the south.", "Kestrel Lending", "Analyst", "Jul 2016 - Mar 2020", "What I am good at", "SQL, Excel, Tableau", "Where I studied", "B.Com, Example University, 2014"),
  cv("columns mixed together", "Asha Verma  CONTACT", "Program Manager  asha.verma@example.test", "EXPERIENCE  SKILLS", "Lotus Pay  SQL", "Program Manager  Excel", "Apr 2020 - Present  Tableau", "Ran 4 launches  Jira", "Kestrel Lending  EDUCATION", "Analyst  B.Com, Example University", "Jul 2016 - Mar 2020  2014"),
  cv("dates in a column of their own", ...ASHA, "Experience", "Apr 2020 - Present", "Jul 2016 - Mar 2020", "Jan 2014 - Jun 2016", "Program Manager, Lotus Pay", "Ran 4 launches.", "Analyst, Kestrel Lending", "Built reports.", "Trainee, Wren Ltd", "Skills", "SQL, Excel"),
  cv("told as a story", ...ASHA, "Profile", "I joined Lotus Pay in 2020 as a program manager and still work there. Before that I was an analyst at Kestrel Lending from 2016 to 2020, building reports.", "Skills", "SQL, Excel"),
  cv("Hindi headings and dates", ...ASHA, "कार्य अनुभव", "Program Manager, Lotus Pay", "अप्रैल 2020 - वर्तमान", "Ran 4 launches.", "कौशल", "SQL, Excel"),
  cv("a table with numbered rows", ...ASHA, "Work Experience", "S.No\tOrganisation\tDesignation\tPeriod", "1\tLotus Pay\tProgram Manager\t04/2020 to till date", "2\tKestrel Lending\tAnalyst\t07/2016 to 03/2020", "Skills", "SQL, Excel"),
  cv("dates with dots", ...ASHA, "Experience", "Program Manager, Lotus Pay", "04.2020 - Present", "- Ran 4 launches.", "Analyst, Kestrel Lending", "07.2016 - 03.2020", "Skills", "SQL, Excel"),
  cv("jobs read as skills", ...ASHA, "Skills", "SQL, Excel", "Career Journey", "Lotus Pay, Program Manager", "Apr 2020 - Present", "Ran 4 launches.", "Kestrel Lending, Analyst", "Jul 2016 - Mar 2020", "Built reports."),
];

/** Each is read well, so nothing should be offered. */
export const ORDINARY: LabelledCv[] = [
  cv("education with a date range", ...ASHA, ...JOBS, "Education", "Example University", "B.Com", "2011 - 2014"),
  cv("projects with dates", ...ASHA, ...JOBS, "Projects", "Budget app", "Jan 2019 - Mar 2019", "Route planner", "May 2018 - Jul 2018"),
  cv("an email that does not match the name", "Asha Verma", "sunny.days@example.test", ...JOBS),
  cv("a fresher with no work", ...ASHA, "Education", "B.Com, Example University, 2026", "Skills", "SQL, Excel", "Projects", "Budget app in React"),
  cv("a fresher with a dated award", ...ASHA, "Education", "B.Com, Example University, 2026", "Achievements", "Won the 2025 state debate", "Skills", "SQL, Excel"),
  cv("dates inside a bullet", ...ASHA, ...JOBS.map((l) => l.replace("Ran 4 launches.", "Ran 4 launches from 2021 to 2023 for the south."))),
];
