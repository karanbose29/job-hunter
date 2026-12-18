/**
 * Invented CVs, as text the file reader extracts, with what a careful person would take from each.
 * Every name, employer, college, email and number here is made up. Never add a real CV.
 * `ext` is the file type the text stands for; `.doc` text keeps the control characters old Word
 * files leave behind.
 */
export type ExpectedRole = { title: string; where: string; dates: string };
export type CvFixture = {
  id: string;
  ext: "pdf" | "docx" | "doc" | "txt" | "odt" | "rtf";
  layout: string;
  text: string;
  expect: { name: string; headline: string; roles: ExpectedRole[]; skills: string[] };
};

const cv = (...lines: string[]) => lines.join("\n");

export const FIXTURES: CvFixture[] = [
  {
    id: "india-pm", ext: "pdf", layout: "single column, Indian product manager, Areas of Expertise",
    text: cv(
      "Meera Iyengar", "Senior Product Manager", "Bengaluru | meera.iyengar@example.test | +91 90000 11111",
      "Summary", "Product manager with 9 years in payments and lending apps.",
      "Areas of Expertise", "Product Strategy, Roadmapping, SQL, A/B Testing, Stakeholder Management",
      "Experience",
      "Senior Product Manager, Lotus Pay Pvt Ltd", "Apr 2020 - Present",
      "- Grew UPI autopay adoption from 4% to 19% across 2 million users.",
      "Product Manager, Kestrel Lending", "Jul 2016 - Mar 2020",
      "- Cut loan approval time from 3 days to 6 hours.",
      "Education", "MBA, Indian Institute of Management Indore, 2016", "B.Tech, Synthetic Institute of Technology, 2012",
    ),
    expect: {
      name: "Meera Iyengar", headline: "Senior Product Manager",
      roles: [
        { title: "Senior Product Manager", where: "Lotus Pay Pvt Ltd", dates: "Apr 2020 - Present" },
        { title: "Product Manager", where: "Kestrel Lending", dates: "Jul 2016 - Mar 2020" },
      ],
      skills: ["Product Strategy", "Roadmapping", "SQL", "A/B Testing", "Stakeholder Management"],
    },
  },
  {
    id: "india-engineer", ext: "docx", layout: "Indian backend engineer, Technical Skills with categories",
    text: cv(
      "Arjun Menon", "Backend Engineer", "Pune, India", "arjun.menon@example.test | +91 98000 22222",
      "Professional Summary", "Backend engineer building high-volume order systems.",
      "Technical Skills", "Languages: Java, Python", "Frameworks: Spring Boot, Django", "Cloud: AWS, Docker, Kubernetes",
      "Work Experience",
      "Software Engineer II | Saffron Retail Tech | Jan 2021 - Present",
      "- Built an order service handling 3,000 requests a second.",
      "Software Engineer | Monsoon Logistics | Jun 2018 - Dec 2020",
      "- Moved batch jobs to Kubernetes, cutting cost by 30%.",
      "Education", "B.E. Computer Engineering, Synthetic College of Engineering, 2018",
    ),
    expect: {
      name: "Arjun Menon", headline: "Backend Engineer",
      roles: [
        { title: "Software Engineer II", where: "Saffron Retail Tech", dates: "Jan 2021 - Present" },
        { title: "Software Engineer", where: "Monsoon Logistics", dates: "Jun 2018 - Dec 2020" },
      ],
      skills: ["Java", "Python", "Spring Boot", "Django", "AWS", "Docker", "Kubernetes"],
    },
  },
  {
    id: "two-column", ext: "pdf", layout: "two-column PDF read across, skills and contact interleaved",
    text: cv(
      "Kavya Reddy",
      "Data Analyst",
      "kavya.reddy@example.test",
      "+91 97000 33333",
      "Hyderabad",
      "SKILLS",
      "Python",
      "SQL",
      "Tableau",
      "Power BI",
      "EXPERIENCE",
      "Data Analyst",
      "Banyan Insurance",
      "Mar 2022 - Present",
      "- Built claims dashboards used by 40 branch managers.",
      "Junior Analyst",
      "Peacock Market Research",
      "Aug 2020 - Feb 2022",
      "- Cleaned survey data for 12 client studies.",
      "EDUCATION",
      "B.Sc Statistics, Synthetic University, 2020",
    ),
    expect: {
      name: "Kavya Reddy", headline: "Data Analyst",
      roles: [
        { title: "Data Analyst", where: "Banyan Insurance", dates: "Mar 2022 - Present" },
        { title: "Junior Analyst", where: "Peacock Market Research", dates: "Aug 2020 - Feb 2022" },
      ],
      skills: ["Python", "SQL", "Tableau", "Power BI"],
    },
  },
  {
    id: "no-headings", ext: "docx", layout: "minimalist executive CV with no section headings",
    text: cv(
      "Rohan Kapoor",
      "Chief Operating Officer",
      "rohan.kapoor@example.test | +91 96000 44444 | Mumbai",
      "Operations leader who has run plants and supply chains for consumer goods companies.",
      "Chief Operating Officer, Ganges Consumer Foods, 2019 - Present",
      "- Ran 6 plants and 1,800 people; raised on-time delivery to 97%.",
      "Vice President Operations, Deccan Home Products, 2014 - 2019",
      "- Cut warehouse cost by 22% in two years.",
      "MBA, Synthetic School of Management, 2008",
    ),
    expect: {
      name: "Rohan Kapoor", headline: "Chief Operating Officer",
      roles: [
        { title: "Chief Operating Officer", where: "Ganges Consumer Foods", dates: "2019 - Present" },
        { title: "Vice President Operations", where: "Deccan Home Products", dates: "2014 - 2019" },
      ],
      skills: [],
    },
  },
  {
    id: "us-resume", ext: "pdf", layout: "US resume, Month YYYY – Present with en dash, GPA, certifications",
    text: cv(
      "Jordan Ellis", "jordan.ellis@example.test | (555) 010-2030 | Austin, TX",
      "Marketing Manager",
      "EXPERIENCE",
      "Marketing Manager", "Bluebonnet Software, Austin, TX", "March 2021 – Present",
      "• Grew qualified leads 48% with a rebuilt email program.",
      "Marketing Associate", "Pecan Analytics, Dallas, TX", "June 2018 – February 2021",
      "• Ran 30 webinars a year with an average of 400 sign-ups.",
      "EDUCATION", "B.A. Communications, Synthetic State University, 2018, GPA 3.7",
      "CERTIFICATIONS", "Google Analytics Certification", "HubSpot Inbound Marketing",
      "SKILLS", "SEO, Google Analytics, HubSpot, Content Marketing, Email Marketing",
    ),
    expect: {
      name: "Jordan Ellis", headline: "Marketing Manager",
      roles: [
        { title: "Marketing Manager", where: "Bluebonnet Software, Austin, TX", dates: "March 2021 - Present" },
        { title: "Marketing Associate", where: "Pecan Analytics, Dallas, TX", dates: "June 2018 - February 2021" },
      ],
      skills: ["SEO", "Google Analytics", "HubSpot", "Content Marketing", "Email Marketing"],
    },
  },
  {
    id: "uk-cv", ext: "docx", layout: "UK CV, Personal Profile, Employment History, Key Skills",
    text: cv(
      "Harriet Moss", "Finance Business Partner", "Leeds | harriet.moss@example.test | 07700 900123",
      "Personal Profile", "Chartered accountant supporting operations teams with planning and reporting.",
      "Key Skills", "Financial Planning, Budgeting, Forecasting, Excel, SAP",
      "Employment History",
      "Finance Business Partner – Thornbury Logistics Ltd", "Sep 2019 – Present",
      "- Led a £40m annual budget across 9 depots.",
      "Management Accountant – Wren & Hollis", "Oct 2015 – Aug 2019",
      "- Closed the monthly accounts in 4 days instead of 8.",
      "Education", "ACA, Synthetic Institute of Accountants, 2017", "BSc Economics, Synthetic University of Leeds, 2015",
    ),
    expect: {
      name: "Harriet Moss", headline: "Finance Business Partner",
      roles: [
        { title: "Finance Business Partner", where: "Thornbury Logistics Ltd", dates: "Sep 2019 - Present" },
        { title: "Management Accountant", where: "Wren & Hollis", dates: "Oct 2015 - Aug 2019" },
      ],
      skills: ["Financial Planning", "Budgeting", "Forecasting", "Excel", "SAP"],
    },
  },
  {
    id: "eu-cv", ext: "pdf", layout: "European CV, MM/YYYY dates, Work History, Languages",
    text: cv(
      "Lena Vogel", "UX Designer", "Berlin, Germany | lena.vogel@example.test",
      "Work History",
      "UX Designer, Spree Mobility GmbH", "03/2020 - present",
      "- Redesigned booking flow; completed bookings rose 17%.",
      "Junior UX Designer, Havel Media", "09/2017 - 02/2020",
      "- Ran 50 usability sessions for news apps.",
      "Skills", "Figma, User Research, Prototyping, Usability Testing",
      "Languages", "German (native), English (fluent)",
      "Education", "M.A. Interaction Design, Synthetic University of the Arts, 2017",
    ),
    expect: {
      name: "Lena Vogel", headline: "UX Designer",
      roles: [
        { title: "UX Designer", where: "Spree Mobility GmbH", dates: "03/2020 - Present" },
        { title: "Junior UX Designer", where: "Havel Media", dates: "09/2017 - 02/2020" },
      ],
      skills: ["Figma", "User Research", "Prototyping", "Usability Testing"],
    },
  },
  {
    id: "fresher", ext: "pdf", layout: "fresher with projects and an internship",
    text: cv(
      "Sneha Patil", "sneha.patil@example.test | +91 95000 55555 | Nagpur",
      "Career Objective", "Computer science graduate looking for a first role in web development.",
      "Education", "B.Tech Computer Science, Synthetic Institute of Technology, 2026, CGPA 8.4",
      "Internship",
      "Web Development Intern, Tamarind Labs", "May 2025 - Jul 2025",
      "- Built 4 React pages for a clinic booking app.",
      "Projects", "Expense Tracker: a React and Node.js app with charts.", "Library System: Java and MySQL.",
      "Skills", "JavaScript, React, Node.js, Java, MySQL, Git",
    ),
    expect: {
      name: "Sneha Patil", headline: "",
      roles: [{ title: "Web Development Intern", where: "Tamarind Labs", dates: "May 2025 - Jul 2025" }],
      skills: ["JavaScript", "React", "Node.js", "Java", "MySQL", "Git"],
    },
  },
  {
    id: "career-switcher", ext: "docx", layout: "teacher moving to instructional design, Core Competencies",
    text: cv(
      "Farah Siddiqui", "Instructional Designer", "Lucknow | farah.siddiqui@example.test | +91 94000 66666",
      "Core Competencies", "Instructional Design, Curriculum Development, Articulate Storyline, Moodle",
      "Professional Experience",
      "Instructional Designer (Freelance)", "Synthetic Learning Co", "Jan 2024 - Present",
      "- Built 12 e-learning modules for a nursing course.",
      "Senior Teacher, Chinar Public School", "Jun 2014 - Dec 2023",
      "- Taught chemistry to classes 11 and 12; pass rate 98%.",
      "Academic Background", "M.Sc Chemistry, Synthetic University, 2013", "B.Ed, Synthetic College of Education, 2014",
    ),
    expect: {
      name: "Farah Siddiqui", headline: "Instructional Designer",
      roles: [
        { title: "Instructional Designer (Freelance)", where: "Synthetic Learning Co", dates: "Jan 2024 - Present" },
        { title: "Senior Teacher", where: "Chinar Public School", dates: "Jun 2014 - Dec 2023" },
      ],
      skills: ["Instructional Design", "Curriculum Development", "Articulate Storyline", "Moodle"],
    },
  },
  {
    id: "doc-artifacts", ext: "doc", layout: "old Word .doc: vertical tabs, form feeds and stray control characters",
    text: [
      "Vikram Joshi\x0bSales Manager\x0bJaipur | vikram.joshi@example.test | +91 93000 77777",
      "\x0cProfile\x0bSales manager for building materials across Rajasthan.",
      "Skills\x0bKey Account Management, Channel Sales, Negotiation, CRM",
      "Experience\x07",
      "Sales Manager, Aravalli Cements Ltd\x07Apr 2018 - Present\x07",
      "- Grew dealer network from 120 to 310.",
      "Area Sales Officer, Thar Tiles\x07Jul 2013 - Mar 2018\x07",
      "- Topped regional sales 3 years running.",
      "\x0cEducation\x0bMBA Marketing, Synthetic Business School, 2013",
    ].join("\r\n"),
    expect: {
      name: "Vikram Joshi", headline: "Sales Manager",
      roles: [
        { title: "Sales Manager", where: "Aravalli Cements Ltd", dates: "Apr 2018 - Present" },
        { title: "Area Sales Officer", where: "Thar Tiles", dates: "Jul 2013 - Mar 2018" },
      ],
      skills: ["Key Account Management", "Channel Sales", "Negotiation", "CRM"],
    },
  },
  {
    id: "same-company", ext: "pdf", layout: "promotions at one company, overlapping dates",
    text: cv(
      "Nisha Agarwal", "Engineering Manager", "nisha.agarwal@example.test | +91 92000 88888 | Gurugram",
      "Experience",
      "Engineering Manager, Neem Health Tech", "Jan 2023 - Present",
      "- Lead 3 teams of 18 engineers.",
      "Senior Software Engineer, Neem Health Tech", "Apr 2020 - Dec 2022",
      "- Built the appointments platform.",
      "Software Engineer, Sal Systems", "Jun 2017 - May 2020",
      "- Freelance mobile work alongside the last year here.",
      "Skills", "Go, PostgreSQL, Kubernetes, Team Leadership",
      "Education", "B.Tech, Synthetic Institute of Technology, 2017",
    ),
    expect: {
      name: "Nisha Agarwal", headline: "Engineering Manager",
      roles: [
        { title: "Engineering Manager", where: "Neem Health Tech", dates: "Jan 2023 - Present" },
        { title: "Senior Software Engineer", where: "Neem Health Tech", dates: "Apr 2020 - Dec 2022" },
        { title: "Software Engineer", where: "Sal Systems", dates: "Jun 2017 - May 2020" },
      ],
      skills: ["Go", "PostgreSQL", "Kubernetes", "Team Leadership"],
    },
  },
  {
    id: "table-layout", ext: "docx", layout: "experience in a Word table, cells read as tab-separated lines",
    text: cv(
      "Imran Shaikh", "Supply Chain Analyst", "imran.shaikh@example.test | +91 91000 99999 | Chennai",
      "Work Experience",
      "Supply Chain Analyst\tCoral Freight Pvt Ltd\tFeb 2021 - Present",
      "- Planned routes for 220 trucks a day.",
      "Inventory Executive\tMarina Retail\tJun 2018 - Jan 2021",
      "- Cut stock-outs by 35%.",
      "Key Skills", "Demand Planning, Inventory Management, Excel, SAP",
      "Education", "B.Com, Synthetic University of Madras, 2018",
    ),
    expect: {
      name: "Imran Shaikh", headline: "Supply Chain Analyst",
      roles: [
        { title: "Supply Chain Analyst", where: "Coral Freight Pvt Ltd", dates: "Feb 2021 - Present" },
        { title: "Inventory Executive", where: "Marina Retail", dates: "Jun 2018 - Jan 2021" },
      ],
      skills: ["Demand Planning", "Inventory Management", "Excel", "SAP"],
    },
  },
  {
    id: "no-skills-section", ext: "txt", layout: "plain text with no skills section: skills only in the lines",
    text: cv(
      "Deepa Nair", "HR Business Partner", "Kochi | deepa.nair@example.test | +91 90100 12121",
      "Experience",
      "HR Business Partner, Backwater Hotels", "Aug 2019 - Present",
      "- Ran recruitment and payroll for 900 staff using Excel and SAP.",
      "HR Executive, Spice Coast Resorts", "May 2015 - Jul 2019",
      "- Handled employee relations and onboarding.",
      "Education", "MBA Human Resources, Synthetic Institute of Management, 2015",
    ),
    expect: {
      name: "Deepa Nair", headline: "HR Business Partner",
      roles: [
        { title: "HR Business Partner", where: "Backwater Hotels", dates: "Aug 2019 - Present" },
        { title: "HR Executive", where: "Spice Coast Resorts", dates: "May 2015 - Jul 2019" },
      ],
      skills: ["Recruitment", "Payroll", "Excel", "SAP", "Employee Relations", "Onboarding"],
    },
  },
  {
    id: "rtf-odt-spacing", ext: "odt", layout: "LibreOffice text: non-breaking spaces, tabs and blank lines",
    text: cv(
      "Tanvi\u00a0Deshmukh", "", "Content\u00a0Writer", "", "tanvi.deshmukh@example.test\t|\t+91 90200 34343",
      "", "WORK HISTORY", "",
      "Content Writer, Lotus Words Agency", "Oct 2021 – Present",
      "- Wrote 300 product pages for travel brands.",
      "", "Copywriter, Kite Ads", "Jan 2019 – Sep 2021",
      "- Wrote radio and print ads for 15 clients.",
      "", "SKILLS", "Copywriting, SEO, Content Strategy, WordPress",
      "", "EDUCATION", "B.A. English, Synthetic College, 2018",
    ),
    expect: {
      name: "Tanvi Deshmukh", headline: "Content Writer",
      roles: [
        { title: "Content Writer", where: "Lotus Words Agency", dates: "Oct 2021 - Present" },
        { title: "Copywriter", where: "Kite Ads", dates: "Jan 2019 - Sep 2021" },
      ],
      skills: ["Copywriting", "SEO", "Content Strategy", "WordPress"],
    },
  },
];
