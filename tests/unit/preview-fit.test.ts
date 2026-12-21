/** The extension's fit preview: plain rules, the candidate's own session, nothing stored. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { preferencesSchema, profileDataSchema } from "@/lib/profile";

const getUser = vi.hoisted(() => vi.fn());
const approved = vi.hoisted(() => vi.fn());
const saved = vi.hoisted(() => ({ byUrl: [] as unknown[], byName: [] as unknown[], calls: [] as string[] }));
/** jobs lookups: by address (eq source_url) or by company and title (ilike). */
const from = vi.hoisted(() => vi.fn(() => {
  let byName = false;
  const q = {
    select: () => q, eq: (col: string) => { saved.calls.push(col); return q; },
    ilike: () => { byName = true; return q; },
    limit: async () => ({ data: byName ? saved.byName : saved.byUrl, error: null }),
  };
  return q;
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser }, from }) }));
vi.mock("@/lib/services/profile", () => ({ getApprovedProfile: approved }));
vi.mock("@/lib/services/learning-rules", () => ({ loadReaderRules: async () => ({ headings: {}, skills: { add: [], suppress: [] } }) }));

import { POST } from "@/app/api/extension/preview-fit/route";
import { EXTENSION_ORIGINS } from "@/lib/same-origin";
import { previewRequest } from "../../extension/lib.js";

const USER = "11111111-1111-4111-8111-111111111111";
const post = (body: unknown, headers: Record<string, string> = {}) => POST(new Request("https://job-hunter.test/api/extension/preview-fit", {
  method: "POST", headers: { host: "job-hunter.test", origin: EXTENSION_ORIGINS[0], "content-type": "application/json", ...headers }, body: JSON.stringify(body),
}));
const profile = {
  data: profileDataSchema.parse({ full_name: "Synthetic Candidate", location: "Pune", years_experience: 6, skills: ["SQL", "Tableau"],
    facts: [{ id: "F1", kind: "experience", text: "Built claims dashboards in Tableau with SQL for 40 branch managers" }] }),
  preferences: preferencesSchema.parse({ desired_roles: "Data Analyst", locations: "Pune", work_arrangement: "any" }),
};
const DESCRIPTION = [
  "What you will do",
  "• Build dashboards in Tableau for the sales team",
  "• Write SQL to answer questions from finance",
  "• 4+ years of analytics experience",
  "• Experience with Python and Airflow pipelines",
  "• Present findings to regional business heads every month",
].join("\n");
const page = { url: "https://jobs.example.test/analyst-123", title: "Data Analyst - Synthetic Freight", role: "Data Analyst", company: "Synthetic Freight", place: "Pune", text: DESCRIPTION };

beforeEach(() => {
  getUser.mockResolvedValue({ data: { user: { id: USER } } });
  approved.mockResolvedValue(profile);
  saved.byUrl = []; saved.byName = []; saved.calls = [];
});

describe("POST /api/extension/preview-fit", () => {
  it("scores the page with plain rules, the same every time, with the skills behind it", async () => {
    const res = await post(previewRequest(page));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ fitStatus: "scored", alreadySaved: false, matchedSkills: ["SQL", "Tableau"] });
    expect(body.percentage).toBeGreaterThan(0);
    expect(body.missingSkills).toEqual(expect.arrayContaining(["Python", "Airflow"]));
    expect(body.displayLabel).toBe(`Fit: ${body.percentage}% ${body.bucket}`);
    expect(await (await post(previewRequest(page))).json()).toEqual(body);
  });

  it("says open to check when the page shows too little of the description", async () => {
    const body = await (await post(previewRequest({ ...page, text: "Data Analyst in Pune." }))).json();
    expect(body).toMatchObject({ fitStatus: "insufficient_text", percentage: null, bucket: null, displayLabel: "Fit: open to check" });
  });

  it("says when the job is already on the board, by address or by company and title", async () => {
    saved.byUrl = [{ id: "j" }];
    expect((await (await post(previewRequest(page))).json()).alreadySaved).toBe(true);
    saved.byUrl = []; saved.byName = [{ id: "j" }];
    expect((await (await post(previewRequest(page))).json()).alreadySaved).toBe(true);
    expect(saved.calls).toContain("source_url");
  });

  it("answers only our pages and the extension, for a signed-in candidate with an approved profile", async () => {
    expect((await post(previewRequest(page), { origin: "https://evil.example" })).status).toBe(403);
    getUser.mockResolvedValueOnce({ data: { user: null } });
    expect((await post(previewRequest(page))).status).toBe(401);
    approved.mockResolvedValueOnce(null);
    const res = await post(previewRequest(page));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/Approve your profile/);
    expect((await post({ descriptionText: 5 })).status).toBe(400);
  });

  it("sends the page's title, employer, place and description with its line breaks", () => {
    expect(previewRequest({ ...page, text: "a\r\nb" })).toEqual({ title: "Data Analyst", company: "Synthetic Freight", location: "Pune", salaryText: "", descriptionText: "a\nb", jobUrl: page.url });
    expect(previewRequest({ url: "u", title: "Tab title", text: "" }).title).toBe("Tab title");
  });
});
