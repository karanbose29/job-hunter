import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import { env, newUser, signIn } from "./helpers";

const opts = { auth: { persistSession: false } };
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_TEST_SECRET_KEY, opts);
const FACT = "Owned the merchant onboarding roadmap and cut onboarding time from 9 days to 4 days";
// Enough of a posting to be given a fit % (at least 200 characters and 3 requirements).
const SUMMARY = "Own merchant onboarding for our payments app. Experience owning a merchant onboarding roadmap is required. Knowledge of SQL for onboarding analysis. 5+ years of product experience in payments or fintech.";

/** A candidate with an approved profile, one strong match from a feed and one answer the agent drafted. */
async function candidate(titles: string[]) {
  const u = await newUser();
  const client = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, opts);
  const { data } = await client.auth.signInWithPassword(u);
  const user_id = data.user!.id;
  const ok = <T,>(r: { data: T; error: unknown }) => { expect(r.error).toBeNull(); return r.data; };
  const pv = ok(await admin.from("profile_versions").insert({
    user_id, version: 1, status: "approved", approved_at: new Date().toISOString(), preferences: {},
    data: { full_name: "Asha Example", headline: "Zeppelin Pilot", location: "Pune", skills: ["SQL"], facts: [{ id: "F3", kind: "achievement", text: FACT }] },
  }).select("id").single())!;
  // Delivered just now, so opening the page adds nothing from a local company list.
  ok(await admin.from("catalog_deliveries").upsert({ user_id, profile_version: pv.id, delivered_at: new Date().toISOString() }));
  const src = ok(await admin.from("job_sources").insert({ user_id, provider: "rss", board: "e2e-feed", company: "E2E feed", feed_url: "https://feeds.example.com/e2e" }).select("id").single())!;
  ok(await admin.from("found_jobs").insert(titles.map((title, i) => ({
    user_id, source_id: src.id, external_id: `e-${i}`, title, company: "Acme Pay", location: "Pune", url: "https://jobs.example.com/1", summary: SUMMARY,
    match_level: "meets", match_profile_version: pv.id, fit_profile_version: pv.id,
    match: { method: "preferences_v3", level: "meets", criteria: [{ topic: "Role", result: "meets", note: "The title matches." }], to_check: 0, skills: ["SQL"] },
  }))));
  ok(await admin.from("saved_answers").insert({ user_id, question: "Have you built onboarding flows?", answer: "Yes, for merchants.", fact_ids: ["F3"], confidence: "inferred" }));
  return { u, client };
}

test("a match is prepared by hand, reviewed, confirmed and marked as applied", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const { u, client } = await candidate(["Head of Onboarding", "Product Lead"]);
  await signIn(page, u);
  // The dashboard is home: it names the best matches and leads to Hunt.
  await expect(page).toHaveURL(/\/dashboard$/);
  const best = page.getByRole("region", { name: "Your best matches" });
  await expect(best.getByRole("listitem")).toHaveCount(2);
  await best.getByRole("link", { name: "Prepare them on Hunt" }).click();
  await expect(page).toHaveURL(/\/hunt$/);
  const views = page.getByRole("navigation", { name: "Hunt views" });
  await expect(views.getByRole("link", { name: "Today's matches 2" })).toHaveAttribute("aria-current", "page");
  const card = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Head of Onboarding" }) });
  await expect(card).toContainText("RSS alert");
  await expect(card).toContainText("Matches your preferences");
  await expect(card).toContainText(/Why it matches:\s*SQL/);

  // Only the best match has the orange button.
  await expect(page.locator(".btn-primary:visible")).toHaveText([/^Prepare /]);
  await page.getByRole("button", { name: "Skip Product Lead" }).click();
  await expect(page.getByText(/Skipped Product Lead.* at Acme Pay\./)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Product Lead" })).toHaveCount(0);

  await test.step("prepare with the candidate's own AI app", async () => {
    await card.getByRole("button", { name: "Prepare Head of Onboarding" }).click();
    await expect(page.getByRole("heading", { name: "Prepare Head of Onboarding at Acme Pay" })).toBeVisible();
    await page.getByRole("button", { name: "Create request" }).click();
    const request = await page.getByLabel("Request for your AI app").inputValue();
    const request_id = request.match(/[0-9a-f]{8}-[0-9a-f-]{27}/)![0];
    const reply = { ...JSON.parse(readFileSync("fixtures/sample-ai-reply.json", "utf8")), request_id };
    await page.getByLabel("Paste the reply").fill(JSON.stringify(reply));
    await page.getByRole("button", { name: "Check and import" }).click();
    await expect(page).toHaveURL(/\/hunt\?view=ready&job=/);
  });

  const review = page.getByRole("article", { name: "Head of Onboarding" });
  await test.step("the logo leads home, which says what to do next", async () => {
    await page.getByRole("link", { name: "Job Hunter, home" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByRole("heading", { name: "Hello, Asha", level: 1 })).toBeVisible();
    await expect(page.getByRole("region", { name: "Your applications" }).getByRole("link", { name: "Ready 1" })).toBeVisible();
    const next = page.getByRole("region", { name: "Needs your attention" });
    await expect(next).toContainText("Check 2 drafts");
    await next.getByRole("link", { name: /Check 2 drafts, Head of Onboarding/ }).click();
    await expect(page).toHaveURL(/\/hunt\?view=ready&job=/);
  });
  await test.step("approve the cover note, then download and copy it", async () => {
    await expect(review).toContainText("Before you apply: approve 2 drafts and check 1 drafted answer.");
    await expect(review.getByRole("checkbox", { checked: true })).toHaveCount(0); // nothing is ticked for them
    await review.getByRole("button", { name: "Approve", exact: true }).click();
    await expect(page).toHaveURL(/\/hunt\?view=ready&job=/);
    await expect(review.getByRole("link", { name: "Download Word (.docx)" })).toHaveAttribute("href", /\/jobs\/.+\/documents\/.+format=docx/);
    await review.getByRole("button", { name: "Copy text" }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("excited to apply");
  });

  await test.step("confirming an edited drafted answer makes it verified", async () => {
    const answer = review.getByRole("listitem").filter({ hasText: "Have you built onboarding flows?" });
    await expect(answer).toContainText("AI Inferred: Review");
    await expect(answer.getByRole("button", { name: "Copy answer" })).toHaveCount(0);
    await answer.getByRole("textbox").fill("Yes: merchant onboarding, from 9 days to 4.");
    await answer.getByRole("button", { name: "Confirm and save to memory" }).click();
    await expect(answer).toContainText("Verified");
    await expect(answer.getByRole("button", { name: "Copy answer" })).toBeVisible();
    await expect(review).toContainText("Before you apply: approve 1 draft.");
    const row = await client.from("saved_answers").select("answer, confidence").single();
    expect(row.data).toEqual({ answer: "Yes: merchant onboarding, from 9 days to 4.", confidence: "verified" });
  });

  await test.step("mark as applied moves the card on Track", async () => {
    await expect(review.getByRole("button", { name: "Open employer application" })).toBeVisible();
    await review.getByRole("button", { name: "Mark as applied" }).click();
    await expect(page.getByText("Marked as applied.", { exact: false })).toBeVisible();
    await expect(page.getByText("Nothing to review yet.")).toBeVisible();
    await page.goto("/track");
    await expect(page.getByRole("region", { name: /^Applied/ })).toContainText("Head of Onboarding");
    const row = await client.from("applications").select("stage, applied_at").single();
    expect(row.data).toMatchObject({ stage: "applied", applied_at: expect.any(String) });
  });
});

test("with a connected key: runs left, batch results and clear failures", async ({ page }) => {
  test.skip(env.BYOK_ENABLED !== "1", "Needs candidates' own keys turned on (BYOK_ENABLED=1 in .env.local).");
  const { u, client } = await candidate(["Head of Onboarding", "Product Lead"]);
  const key = await client.rpc("upsert_user_ai_connection", { p_provider: "gemini", p_api_key: "synthetic-e2e-key-not-real", p_key_hint: "...real", p_default_model: "gemini-3.5-flash-lite" });
  expect(key.error).toBeNull();
  await admin.from("user_ai_connections").update({ is_valid: true, verified_at: new Date().toISOString() }).eq("key_hint", "...real");
  // The provider is never called: the app's own endpoint is stood in for.
  let reply: { status: number; json: object } = { status: 200, json: {} };
  const sent: object[] = [];
  await page.route("**/api/hunt/prepare", async (route) => { sent.push(route.request().postDataJSON()); await route.fulfill(reply); });

  await signIn(page, u);
  await page.goto("/hunt");
  const agent = page.getByRole("region", { name: "Hunt Agent" });
  await expect(agent).toContainText("Gemini 3.5 Flash-Lite");
  await expect(agent).toContainText("25 of 25 runs left this month");
  const run = agent.getByRole("button", { name: "Run Hunt on top 2 by fit" });

  reply = { status: 429, json: { error: "You have used all 25 agent runs for this month." } };
  await run.click();
  await expect(agent.getByRole("alert")).toContainText("all 25 agent runs");
  expect(sent.at(-1)).toEqual({ batchLimit: 5, sort: "fit" });

  const id = "11111111-1111-4111-8111-111111111111";
  const item = (title: string) => ({ foundJobId: title, title, company: "Acme Pay" });
  reply = { status: 200, json: { processed: 2, succeeded: 1, skippedQuota: 0, fallbackHandoff: 0, errors: [], items: [
    { ...item("Head of Onboarding"), outcome: "prepared", jobId: id }, { ...item("Product Lead"), outcome: "error", message: "Your AI provider is busy." },
  ] } };
  await run.click();
  await expect(agent).toContainText("1 of 2 prepared. Nothing has been sent");
  await expect(agent.getByRole("link", { name: "Review Head of Onboarding" })).toHaveAttribute("href", `/hunt?view=ready&job=${id}`);
  await expect(agent).toContainText("Your AI provider is busy.");
  await expect(agent.getByRole("alert")).toHaveCount(0);

  // One job whose provider call fails: it is saved, stays in the queue and can be prepared by hand.
  reply = { status: 422, json: { error: "Your AI provider rejected the key.", kind: "auth" } };
  await page.getByRole("button", { name: "Prepare Product Lead" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "rejected the key" })).toContainText("check your AI key");
  const saved = await client.from("jobs").select("id").eq("title", "Product Lead").single();
  expect(sent.at(-1)).toEqual({ jobId: saved.data!.id });
  await page.getByRole("link", { name: "Prepare it with your own AI app instead" }).click();
  await expect(page.getByRole("heading", { name: "Prepare Product Lead at Acme Pay" })).toBeVisible();
});

test("a match like an earlier package offers to adapt it, or to start fresh", async ({ page }) => {
  test.skip(env.BYOK_ENABLED !== "1", "Needs candidates' own keys turned on (BYOK_ENABLED=1 in .env.local).");
  const { u, client } = await candidate(["Head of Onboarding", "Data Analyst"]);
  const user_id = (await client.auth.getUser()).data.user!.id;
  const ok = <T,>(r: { data: T; error: unknown }) => { expect(r.error).toBeNull(); return r.data; };
  ok(await client.rpc("upsert_user_ai_connection", { p_provider: "gemini", p_api_key: "synthetic-e2e-key-not-real", p_key_hint: "...real", p_default_model: "gemini-3.5-flash-lite" }));
  ok(await admin.from("user_ai_connections").update({ is_valid: true, verified_at: new Date().toISOString() }).eq("user_id", user_id));
  const pv = ok(await admin.from("profile_versions").select("id").eq("user_id", user_id).single())!;
  const job = ok(await admin.from("jobs").insert({ user_id, title: "Head of Onboarding", company: "Beta Pay", description: "Own onboarding. SQL." }).select("id").single())!;
  const app = ok(await admin.from("applications").insert({ user_id, job_id: job.id, stage: "preparing" }).select("id").single())!;
  const item = { original: FACT, proposed: "Cut merchant onboarding from 9 days to 4 days", fact_ids: ["F3"], reason: "Focus", checks: [], sources: [{ id: "F3", text: FACT }] };
  const doc = (job_id: string, content: object) => admin.from("document_versions").insert({ user_id, job_id, profile_version_id: pv.id, kind: "cv_wording", origin: "external_ai", reported_provider: "gemini (own key)", content });
  ok(await doc(job.id, { items: [item] }));

  const sent: { jobId: string }[] = [];
  let status = 422;
  await page.route("**/api/hunt/prepare", async (route) => {
    sent.push(route.request().postDataJSON());
    const jobId = sent.at(-1)!.jobId;
    if (status === 422) return route.fulfill({ status, json: { error: "Your AI provider is busy." } });
    // What the server saves for an adapted job; the provider is never called.
    ok(await doc(jobId, { items: [item], adapted_from: { application_id: app.id, title: "Head of Onboarding", company: "Beta Pay" } }));
    ok(await admin.from("applications").update({ stage: "preparing" }).eq("job_id", jobId));
    return route.fulfill({ json: { status: "prepared", jobId } });
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, u);
  await page.goto("/hunt");
  const card = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Head of Onboarding" }) });
  await expect(card).toContainText("100% similar to your Beta Pay package");
  const other = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Data Analyst" }) });
  await expect(other).not.toContainText("similar to your");
  await expect(other.getByRole("button", { name: "Prepare Data Analyst" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await card.getByRole("button", { name: "Generate Fresh" }).click();
  await expect(card.getByRole("alert")).toContainText("provider is busy");
  expect(Object.keys(sent.at(-1)!)).toEqual(["jobId"]);

  status = 200;
  await card.getByRole("button", { name: "Adapt from Beta Pay" }).click();
  await expect(page).toHaveURL(/view=ready&job=/);
  expect(sent.at(-1)).toMatchObject({ donorApplicationId: app.id });
  await expect(page.getByRole("article", { name: "Head of Onboarding" })).toContainText("adapted from your Beta Pay package");
});

test("each card on Jobs shows its fit check, with strengths and gaps on request", async ({ page }) => {
  test.skip(env.JOB_SOURCES_ENABLED !== "1", "Needs the job list turned on (JOB_SOURCES_ENABLED=1 in .env.local).");
  const { u, client } = await candidate(["Head of Onboarding", "Product Lead"]);
  // A posting with only a line of text is never given a fit %.
  const thin = await admin.from("found_jobs").update({ summary: "Own merchant onboarding." }).eq("user_id", (await client.auth.getUser()).data.user!.id).eq("title", "Product Lead");
  expect(thin.error).toBeNull();
  await signIn(page, u);
  await page.goto("/sources");
  const open = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Product Lead" }) }).getByTestId("card-fit");
  await expect(open).toContainText("Fit check: Open to check · too little of this posting is here to score it.");
  const card = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Head of Onboarding" }) });
  const fit = card.getByTestId("card-fit");
  await expect(fit).toContainText(/Fit check: \d+% (Strong|Partial|Low) match · \d+ of \d+ requirements shown in your profile/);
  await expect(fit.getByRole("heading", { name: /Strengths with evidence/ })).toBeHidden();
  await fit.getByText("See strengths and gaps").click();
  await expect(fit.getByRole("heading", { name: /Strengths with evidence \(\d+\)/, level: 4 })).toBeVisible();
  await expect(fit).toContainText(FACT);
});
