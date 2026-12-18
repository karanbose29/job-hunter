/**
 * Built-in skill tags offered on the profile page. Each is written the way job postings write it,
 * because a job is checked for the candidate's skills as whole phrases (see skillsIn in
 * fit/match.ts). Suggestions are only offered: nothing is added unless the candidate chooses it.
 */
import { skillsIn } from "@/lib/fit/match";

type Area = { name: string; roles: RegExp; skills: string[] };

export const SKILL_AREAS: Area[] = [
  { name: "Leadership and strategy", roles: /\b(director|chief|ceo|coo|president|vp|head|general manager|business head|board|founder|strategy|partner)\b/i,
    skills: ["Strategy", "Business strategy", "Strategic planning", "Leadership", "Team management", "Stakeholder management", "P&L", "Governance", "Corporate governance", "Business development", "Change management", "Transformation", "M&A", "Due diligence", "Partnerships", "Negotiation", "Decision making", "Executive communication", "Board reporting", "Risk management", "Market entry", "Business planning", "Budgeting", "OKRs", "Mentoring", "Coaching"] },
  { name: "Operations and supply chain", roles: /\b(operations?|supply|logistics|procurement|plant|production|manufacturing|warehouse|quality)\b/i,
    skills: ["Operations", "Operations management", "Process improvement", "Supply chain", "Procurement", "Sourcing", "Vendor management", "Logistics", "Inventory management", "Warehouse management", "Demand planning", "Manufacturing", "Production planning", "Quality control", "Quality assurance", "Lean", "Six Sigma", "Kaizen", "ERP", "SAP", "Contract management", "International trade", "Trade compliance", "SLA", "SOPs", "Capacity planning", "Automation"] },
  { name: "Finance and accounting", roles: /\b(finance|financial|account(s|ant|ing)|cfo|audit|tax|treasury|investment|banking|credit)\b/i,
    skills: ["Financial modeling", "Financial analysis", "Forecasting", "FP&A", "Accounting", "Financial reporting", "Budgeting", "Valuation", "Corporate finance", "Investment", "Treasury", "Taxation", "GST", "Audit", "Internal controls", "IFRS", "GAAP", "Reconciliation", "Accounts payable", "Accounts receivable", "Cash flow", "Working capital", "Cost control", "Credit risk", "Compliance", "Tally", "Excel", "NetSuite", "Fundraising", "Investor relations"] },
  { name: "Sales and customers", roles: /\b(sales|account (manager|executive)|business development|customer|revenue|partnerships?|support)\b/i,
    skills: ["Sales", "B2B sales", "Enterprise sales", "SaaS", "Account management", "Key account management", "Customer success", "Customer service", "Customer support", "Customer experience", "Lead generation", "Prospecting", "Pipeline management", "Sales operations", "Solution selling", "Presales", "Revenue growth", "Pricing", "CRM", "Salesforce", "HubSpot", "Zendesk", "Negotiation", "Upselling", "Renewals", "Onboarding", "Channel sales", "Go-to-market"] },
  { name: "Marketing and content", roles: /\b(marketing|brand|content|growth|seo|communications?|pr|social|copywriter|writer|editor)\b/i,
    skills: ["Marketing", "Digital marketing", "Brand management", "Product marketing", "Performance marketing", "Content marketing", "Content strategy", "Copywriting", "SEO", "SEM", "Google Ads", "Google Analytics", "Social media", "Email marketing", "Marketing automation", "Demand generation", "Account-based marketing", "Market research", "Campaign management", "Public relations", "Events", "Storytelling", "Growth", "Lifecycle marketing", "Influencer marketing"] },
  { name: "Product and projects", roles: /\b(product|program|programme|project|scrum|delivery|business analyst)\b/i,
    skills: ["Product management", "Product strategy", "Roadmap", "User research", "Product discovery", "Prioritization", "Project management", "Program management", "Agile", "Scrum", "Kanban", "Jira", "Confluence", "Requirements gathering", "User stories", "A/B testing", "Experimentation", "Product analytics", "Business analysis", "Cross-functional", "Stakeholder management", "Go-to-market", "PMP", "Risk management", "Documentation", "Wireframes"] },
  { name: "Data and AI", roles: /\b(data|analyst|analytics|scientist|machine learning|ml|ai|bi)\b/i,
    skills: ["SQL", "Python", "R", "Excel", "Data analysis", "Data visualization", "Tableau", "Power BI", "Looker", "Statistics", "Machine learning", "Deep learning", "AI", "Generative AI", "LLMs", "Prompt engineering", "NLP", "Computer vision", "PyTorch", "TensorFlow", "Pandas", "Spark", "Airflow", "dbt", "Snowflake", "BigQuery", "Databricks", "Data engineering", "Data modeling", "Data governance", "ETL", "Kafka", "Dashboards"] },
  { name: "Software engineering", roles: /\b(engineer|developer|software|architect|devops|sre|programmer|technology|cto|qa|tester|security|it)\b/i,
    skills: ["JavaScript", "TypeScript", "React", "Next.js", "Node.js", "Angular", "Vue", "HTML", "CSS", "Java", "Spring Boot", "Kotlin", "Swift", "Go", "C++", "C#", ".NET", "Ruby on Rails", "PHP", "Django", "REST APIs", "GraphQL", "Microservices", "System design", "Distributed systems", "PostgreSQL", "MySQL", "MongoDB", "Redis", "AWS", "Azure", "GCP", "Docker", "Kubernetes", "Terraform", "CI/CD", "Linux", "Git", "Android", "iOS", "React Native", "Flutter", "Test automation", "Selenium", "Observability", "Information security", "Networking"] },
  { name: "Design", roles: /\b(design|designer|ux|ui|creative|illustrator)\b/i,
    skills: ["Figma", "UX design", "UI design", "Product design", "Interaction design", "Visual design", "Design systems", "Prototyping", "Usability testing", "User research", "Information architecture", "Accessibility", "Graphic design", "Adobe Creative Suite", "Photoshop", "Illustrator", "After Effects", "Motion design", "Typography", "Branding"] },
  { name: "People and HR", roles: /\b(hr|human resources|people|talent|recruit(er|ing|ment)|training|learning)\b/i,
    skills: ["Recruiting", "Talent acquisition", "Sourcing", "Human resources", "HR operations", "Employee engagement", "Employee relations", "Performance management", "Compensation and benefits", "Payroll", "Learning and development", "Training", "Workforce planning", "Organizational development", "HRIS", "Workday", "Labour law", "Onboarding", "Diversity and inclusion", "Coaching"] },
  { name: "Legal and compliance", roles: /\b(legal|lawyer|counsel|compliance|company secretary|policy|privacy)\b/i,
    skills: ["Contract drafting", "Contract negotiation", "Commercial contracts", "Corporate law", "Compliance", "Regulatory compliance", "Data privacy", "GDPR", "Intellectual property", "Litigation", "Employment law", "Legal research", "Policy", "AML", "KYC", "Risk assessment", "Corporate governance", "ISO 27001", "SOC 2"] },
];

/** Every built-in tag once, in the order above. */
export const BUILT_IN_SKILLS: string[] = [...new Set(SKILL_AREAS.flatMap((a) => a.skills))];
const SPELLING = new Map(BUILT_IN_SKILLS.map((s) => [s.toLowerCase(), s]));

/** Whether this is one of the built-in tags, in any capitals. */
export const isBuiltIn = (skill: string) => SPELLING.has(skill.trim().toLowerCase());

export const MAX_SKILLS = 100;
export const MAX_SKILL_LENGTH = 80;

/** "SQL, python\nsql" → ["SQL", "Python"]: one entry each, with the built-in spelling where there is one. */
export function splitSkills(text: string): string[] {
  return addSkills([], text);
}

/** The list with the typed skills added. Those already there, in any capitals, are left as they are. */
export function addSkills(skills: string[], typed: string): string[] {
  const out = [...skills];
  const have = new Set(skills.map((s) => s.toLowerCase()));
  for (const part of typed.split(/[\n,]/)) {
    const s = part.trim().replace(/\s+/g, " ");
    if (!s || have.has(s.toLowerCase())) continue;
    have.add(s.toLowerCase());
    out.push(SPELLING.get(s.toLowerCase()) ?? s);
  }
  return out;
}

// Too common as ordinary words or initials to suggest just because the CV contains them.
export const AMBIGUOUS_SKILLS = new Set(["R", "Go", "Excel", "Swift", "Spark", "Lean", "Events", "Policy", "Growth", "Investment", "React"]);

/** The words of a profile to look for skills in. */
export const cvTextOf = (p: { headline: string; facts: { text: string }[] }) => [p.headline, ...p.facts.map((f) => f.text)].join("\n");

/**
 * Skills an admin approved from learning signals (/admin, Learning): ones to look for as well as the
 * built-in tags, and tags to stop taking from CV text. Read from the database on the server; empty
 * when there are none, so everything works as before.
 */
export type SkillRules = { add: string[]; suppress: string[] };
export const NO_SKILL_RULES: SkillRules = { add: [], suppress: [] };
const suppressed = (rules: SkillRules) => new Set(rules.suppress.map((s) => s.trim().toLowerCase()));

/** Built-in tags (and approved ones) the candidate's own CV text mentions, less any suppressed. */
export function skillsInCv(cvText: string, rules: SkillRules = NO_SKILL_RULES): string[] {
  const off = suppressed(rules);
  const extra = rules.add.filter((s) => !BUILT_IN_SKILLS.some((b) => b.toLowerCase() === s.toLowerCase()));
  return skillsIn(cvText, [...BUILT_IN_SKILLS.filter((s) => !AMBIGUOUS_SKILLS.has(s)), ...extra]).filter((s) => !off.has(s.toLowerCase()));
}

/** Built-in tags for the kind of work the candidate does or wants, closest area first. */
export function skillsForWork(work: string, known: string[]): string[] {
  const has = new Set(known.map((s) => s.toLowerCase()));
  const ranked = SKILL_AREAS
    .map((a) => ({ a, score: (a.roles.test(work) ? 3 : 0) + a.skills.filter((s) => has.has(s.toLowerCase())).length }))
    .filter((x) => x.score > 0)
    .sort((x, y) => y.score - x.score)
    .slice(0, 3);
  return [...new Set((ranked.length ? ranked.map((x) => x.a) : SKILL_AREAS.slice(0, 1)).flatMap((a) => a.skills))];
}

// Tags that also name a department or an everyday activity: "made sales reports" does not say the
// person sells. The profile page still suggests these, for the candidate to choose.
export const TOO_BROAD = new Set(["Strategy", "Leadership", "Governance", "Transformation", "Partnerships", "Negotiation", "Coaching", "Mentoring", "Operations", "Procurement", "Sourcing", "Logistics",
  "Manufacturing", "Automation", "Accounting", "Treasury", "Audit", "Compliance", "Sales", "Pricing", "Renewals", "Onboarding", "Marketing", "Training", "Documentation", "Statistics",
  "Dashboards", "AI", "Networking", "Accessibility", "Branding", "Litigation", "Recruiting", "Payroll", "Illustrator"]);

/** Fewer skills than this and the profile offers to look for more with the AI. */
export const FEW_SKILLS = 5;

/** Built-in tags a CV's text says the person has: those it mentions, less the ones too broad to take from a passing mention. */
export function skillsFoundInCv(cvText: string, rules: SkillRules = NO_SKILL_RULES): string[] {
  return skillsInCv(cvText, rules).filter((s) => !TOO_BROAD.has(s));
}

/** Leave out skills an admin suppressed: tags candidates keep removing. */
export const withoutSuppressed = (skills: string[], rules: SkillRules = NO_SKILL_RULES) => {
  const off = suppressed(rules);
  return skills.filter((s) => !off.has(s.trim().toLowerCase()));
};
