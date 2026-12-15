/** B3 complete CV, against LOCAL Supabase only, through the real request, import and approve path. */
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { addJob } from "@/lib/services/applications";
import { approveDocument, createHandoffRequest, cvForDocument, importExternalResult, type DocumentVersion } from "@/lib/services/documents";
import { approveDraft, getProfileState, saveDraft, startManualDraft, updatePreferences, uploadCv } from "@/lib/services/profile";
import { preferencesSchema, profileDataSchema } from "@/lib/profile";
import { cvText } from "@/lib/cv/assemble";

const E = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m![1], m![2]]));
if (!E.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1")) throw new Error("Integration tests only run against local Supabase.");

async function makeUser(): Promise<{ supabase: SupabaseClient; userId: string }> {
  const admin = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });
  const email = `test-${randomUUID()}@example.test`;
  const password = randomUUID();
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const supabase = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  const s = await supabase.auth.signInWithPassword({ email, password });
  if (s.error) throw s.error;
  return { supabase, userId: data.user.id };
}

const facts = [
  { id: "F1", kind: "experience", text: "Analyst, Example Retail, Pune, Jan 2020 - Present" },
  { id: "F2", kind: "achievement", text: "Prepared weekly SQL reports for the sales team" },
  { id: "F3", kind: "achievement", text: "Ran pricing tests in two regions" },
];

describe("B3 complete CV from approved facts", () => {
  it("applies the accepted lines to the profile version the wording was prepared from, and stays the same after later edits", async () => {
    const ctx = await makeUser();
    await startManualDraft(ctx);
    await saveDraft(ctx, profileDataSchema.parse({ full_name: "Synthetic Candidate", facts }), preferencesSchema.parse({ desired_roles: "Product Manager", locations: "Bengaluru" }));
    await approveDraft(ctx);
    const { job } = await addJob(ctx, { title: "Sales Analyst", company: "Acme", description: "Needs SQL reporting" });
    const req = await createHandoffRequest(ctx, job.id, ["F2", "F3"], false);
    await importExternalResult(ctx, job.id, JSON.stringify({
      request_id: req.request.id,
      suggestions: [
        { original: "Prepared weekly SQL reports for the sales team", proposed: "Prepared weekly SQL sales reports used by 12 managers", fact_ids: ["F2"] },
        { original: "Ran pricing tests in two regions", proposed: "Ran pricing tests across two regions", fact_ids: ["F3"] },
      ],
    }), "claude");
    const doc = (await ctx.supabase.from("document_versions").select("*").eq("kind", "cv_wording").single()).data as DocumentVersion;
    await approveDocument(ctx, doc.id, [1]);
    const approved = (await ctx.supabase.from("document_versions").select("*").eq("id", doc.id).single()).data as DocumentVersion;

    const first = await cvForDocument(ctx, approved);
    expect(first.cv.applied).toBe(1);
    const text = cvText(first.cv);
    expect(text).toContain("• Ran pricing tests across two regions");
    expect(text).toContain("• Prepared weekly SQL reports for the sales team");
    expect(text).not.toContain("12 managers");

    // A later profile edit and approval does not change the CV for this application.
    await startManualDraft(ctx);
    await saveDraft(ctx, profileDataSchema.parse({ full_name: "Renamed Candidate", facts: facts.slice(0, 2) }), preferencesSchema.parse({ desired_roles: "Product Manager", locations: "Bengaluru" }));
    await approveDraft(ctx);
    const again = await cvForDocument(ctx, approved);
    expect(cvText(again.cv)).toBe(text);
    expect(again.profileVersion).toBe(first.profileVersion);
  });

  it("does not build a CV from another candidate's document", async () => {
    const A = await makeUser();
    await startManualDraft(A);
    await saveDraft(A, profileDataSchema.parse({ full_name: "A", facts }), preferencesSchema.parse({ desired_roles: "Product Manager", locations: "Bengaluru" }));
    await approveDraft(A);
    const pv = (await A.supabase.from("profile_versions").select("id").eq("status", "approved").single()).data!.id as string;
    const B = await makeUser();
    const forged = { id: randomUUID(), kind: "cv_wording", status: "approved", profile_version_id: pv, content: { items: [], accepted: [] } } as unknown as DocumentVersion;
    await expect(cvForDocument(B, forged)).rejects.toThrow(/no longer exists/);
  });
});

describe("What you are looking for", () => {
  it("is filled in from an uploaded CV, and roles and locations are needed to approve and cannot be emptied after", async () => {
    const ctx = await makeUser();
    await uploadCv(ctx, new File([readFileSync("fixtures/synthetic-cv.docx")], "synthetic-cv.docx"));
    const { draft } = await getProfileState(ctx);
    expect(draft!.preferences).toMatchObject({ desired_roles: "Product manager, Senior product manager", locations: "Bengaluru", work_arrangement: "", salary_preference: "", notice_period: "" });

    await saveDraft(ctx, draft!.data, preferencesSchema.parse({ locations: "Bengaluru" }));
    await expect(approveDraft(ctx)).rejects.toThrow("Choose the roles you want before approving");
    await saveDraft(ctx, draft!.data, preferencesSchema.parse({}));
    await expect(approveDraft(ctx)).rejects.toThrow("Choose the roles you want and where you want to work before approving");
    await saveDraft(ctx, draft!.data, draft!.preferences);
    await approveDraft(ctx);

    await expect(updatePreferences(ctx, { desired_roles: "" })).rejects.toThrow("Keep at least one role");
    await expect(updatePreferences(ctx, { locations: " " })).rejects.toThrow("Keep at least one location");
    expect(await updatePreferences(ctx, { locations: "Pune" })).toMatchObject({ changed: true });
  });
});
