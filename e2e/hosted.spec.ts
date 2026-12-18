import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import { env, newUser, signIn } from "./helpers";

// Runs on its own, with HOSTED_AI_ENABLED=1 and a made-up key: see .github/workflows/ci.yml.
// Nothing reaches an AI provider; the app's own endpoint is stood in for.
test.skip(process.env.HOSTED_AI_ENABLED !== "1", "Needs HOSTED_AI_ENABLED=1 and HOSTED_GEMINI_API_KEY=made-up.");

const opts = { auth: { persistSession: false } };
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_TEST_SECRET_KEY, opts);

test("a candidate with no AI key agrees once, prepares a job and can turn it off", async ({ page }) => {
  const u = await newUser();
  const client = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, opts);
  const user_id = (await client.auth.signInWithPassword(u)).data.user!.id;
  const pv = await admin.from("profile_versions").insert({
    user_id, version: 1, status: "approved", approved_at: new Date().toISOString(), preferences: {},
    data: { full_name: "Asha Example", headline: "Zeppelin Pilot", location: "Pune", skills: ["SQL"], facts: [{ id: "F1", kind: "achievement", text: "Flew on time" }] },
  }).select("id").single();
  await admin.from("catalog_deliveries").upsert({ user_id, profile_version: pv.data!.id, delivered_at: new Date().toISOString() });
  const jobs = await admin.from("jobs").insert({ user_id, title: "Head of Onboarding", company: "Acme Pay", description: "Own onboarding." }).select("id").single();
  expect(jobs.error).toBeNull();
  expect((await admin.from("applications").insert({ user_id, job_id: jobs.data!.id, stage: "saved" })).error).toBeNull();

  const sent: object[] = [];
  await page.route("**/api/hunt/prepare", async (route) => {
    sent.push(route.request().postDataJSON());
    await route.fulfill({ status: 422, json: { error: "Job Hunter's AI is busy right now. Try again in a few minutes.", kind: "upstream", hosted: true } });
  });

  await page.goto("/");
  await expect(page.getByRole("heading", { name: "How drafting works" })).toBeVisible();
  await signIn(page, u);
  await expect(page.getByRole("region", { name: "AI runs" })).toContainText("5 of 5 left this month");
  await page.goto("/hunt");
  await expect(page.getByRole("region", { name: "Hunt Agent" })).toContainText("5 of 5 free runs left this month");

  const agree = page.getByRole("group", { name: "Agree to AI drafting" });
  await page.getByRole("button", { name: "Prepare Head of Onboarding" }).click();
  // One short line is always in view; the rest opens from the toggle.
  await expect(agree.getByText("you agree to Google's Gemini drafting this from your profile")).toBeVisible();
  const details = agree.getByText("We do not add your name, email or phone number", { exact: false });
  await expect(details).toBeHidden();
  await agree.getByText("What is shared").click();
  await expect(details).toBeVisible();
  await agree.getByRole("button", { name: "Not now" }).click();
  await expect(agree).toHaveCount(0);
  expect(sent).toEqual([]); // nothing is sent before they agree

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Prepare Head of Onboarding" }).click();
  await expect(agree.getByRole("button", { name: "Agree and prepare" })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await agree.getByRole("button", { name: "Agree and prepare" }).click();
  const alert = page.getByRole("alert").filter({ hasText: "busy right now" });
  await expect(alert).toContainText("This run was not counted.");
  await expect(alert).not.toContainText("AI key");
  expect(sent).toEqual([{ jobId: jobs.data!.id, agree: true }]);

  await page.goto("/account");
  const card = page.locator("form").filter({ has: page.getByRole("heading", { name: "Job Hunter's AI" }) });
  await card.getByRole("button", { name: "Agree and turn on" }).click();
  await expect(page.getByText("Job Hunter's AI is on.")).toBeVisible();
  expect((await client.from("accounts").select("hosted_ai_agreed_at").single()).data!.hosted_ai_agreed_at).not.toBeNull();

  // Once agreed, Prepare asks nothing more.
  await page.goto("/hunt");
  await page.getByRole("button", { name: "Prepare Head of Onboarding" }).click();
  await expect(alert).toBeVisible();
  await expect(agree).toHaveCount(0);
  expect(sent.at(-1)).toEqual({ jobId: jobs.data!.id });

  await page.goto("/account");
  await card.getByRole("button", { name: "Turn off" }).click();
  await expect(page.getByText("Nothing more is sent to it.")).toBeVisible();
  await page.goto("/privacy#job-hunter-ai");
  await expect(page.getByRole("heading", { name: "If you use Job Hunter's AI" })).toBeVisible();
});

test("a profile with few skills offers to find more with the AI, and asks before anything is sent", async ({ page }) => {
  const u = await newUser();
  const client = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, opts);
  const user_id = (await client.auth.signInWithPassword(u)).data.user!.id;
  expect((await admin.from("profile_versions").insert({
    user_id, version: 1, status: "approved", approved_at: new Date().toISOString(), preferences: { desired_roles: "Operations Head", locations: "Pune" },
    data: { full_name: "Ravi Example", headline: "Operations Head", location: "Pune", skills: ["SAP"], facts: [{ id: "F1", kind: "achievement", text: "Ran vendor management for 12 warehouses" }] },
  })).error).toBeNull();

  await signIn(page, u);
  await page.goto("/profile");
  await page.getByRole("button", { name: "Edit skills" }).click();
  const box = page.getByTestId("skills-ai");
  await expect(box).toContainText("Only 1 skill so far.");
  await expect(box).toContainText("without your name, email or phone number");
  // Nothing is sent before the candidate agrees: "Not now" closes the question and calls nothing.
  await box.getByRole("button", { name: "Find skills with AI" }).click();
  const agree = page.getByRole("group", { name: "Agree to AI drafting" });
  await expect(agree.getByRole("button", { name: "Agree and find skills" })).toBeVisible();
  await expect(agree).toContainText("finding skills in your CV lines");
  await agree.getByRole("button", { name: "Not now" }).click();
  await expect(agree).toHaveCount(0);
  expect((await client.from("accounts").select("hosted_ai_agreed_at").single()).data!.hosted_ai_agreed_at).toBeNull();
});
