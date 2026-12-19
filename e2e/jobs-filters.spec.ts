import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import { env, newUser, signIn } from "./helpers";

const opts = { auth: { persistSession: false } };
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_TEST_SECRET_KEY, opts);

/** A candidate with an approved profile and two found jobs: one remote, one hybrid in Pune. */
async function candidate() {
  const u = await newUser();
  const client = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, opts);
  const user_id = (await client.auth.signInWithPassword(u)).data.user!.id;
  const ok = <T,>(r: { data: T; error: unknown }) => { expect(r.error).toBeNull(); return r.data; };
  const pv = ok(await admin.from("profile_versions").insert({
    user_id, version: 1, status: "approved", approved_at: new Date().toISOString(), preferences: {},
    data: { full_name: "Asha Example", headline: "Product Manager", location: "Pune", skills: ["SQL"], facts: [] },
  }).select("id").single())!;
  ok(await admin.from("catalog_deliveries").upsert({ user_id, profile_version: pv.id, delivered_at: new Date().toISOString() }));
  const src = ok(await admin.from("job_sources").insert({ user_id, provider: "rss", board: "e2e-filters", company: "E2E feed", feed_url: "https://feeds.example.com/filters" }).select("id").single())!;
  const job = (i: number, title: string, location: string, workplace: string) => ({
    user_id, source_id: src.id, external_id: `f-${i}`, title, company: "Acme Pay", location, workplace, url: `https://jobs.example.com/${i}`, summary: "Own the roadmap.",
    match_level: "meets", match_profile_version: pv.id, fit_profile_version: pv.id,
    match: { method: "preferences_v3", level: "meets", criteria: [{ topic: "Role", result: "meets", note: "The title matches." }], to_check: 0, skills: [] },
  });
  ok(await admin.from("found_jobs").insert([job(1, "Remote Product Manager", "Bengaluru", "remote"), job(2, "Pune Product Manager", "Pune", "hybrid")]));
  return u;
}

test("on a phone, Jobs filters by location from a bottom sheet, keeps it in the URL and resets", async ({ page }) => {
  test.skip(env.JOB_SOURCES_ENABLED !== "1", "Needs the job list turned on (JOB_SOURCES_ENABLED=1 in .env.local).");
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, await candidate());
  await page.goto("/sources");
  const titles = page.getByRole("region", { name: "Jobs for you" }).getByRole("listitem").getByRole("heading", { level: 3 });
  await expect(titles).toHaveCount(2);
  await expect(page.getByText(/^Matched roles from \d+ hiring companies, updated daily\./)).toBeVisible();

  const filters = page.getByRole("group", { name: "Filters" });
  const chip = (name: string) => filters.locator("summary", { hasText: name });
  await chip("Location").click();
  const sheet = page.getByRole("group", { name: "Location" });
  await expect(sheet).toBeInViewport({ ratio: 1 });
  // The candidate's own city comes first.
  await expect(sheet.getByRole("checkbox").first()).toHaveAccessibleName("Pune");
  await sheet.getByRole("checkbox", { name: "Remote" }).check();
  await sheet.getByRole("button", { name: "Apply" }).click();

  await expect(page).toHaveURL(/[?&]city=Remote(&|$)/);
  await expect(titles).toHaveText(["Remote Product Manager"]);
  await expect(page.getByText("1 filter on")).toBeVisible();
  await expect(chip("Location")).toHaveText("Location: Remote");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

  // Tapping the dimmed screen closes a sheet without applying it.
  await chip("Work mode").click();
  await expect(page.getByRole("group", { name: "Work mode" })).toBeVisible();
  await page.mouse.click(180, 120);
  await expect(page.getByRole("group", { name: "Work mode" })).toBeHidden();

  await page.getByRole("link", { name: "Reset" }).click();
  await expect(page).toHaveURL(/\/sources$/);
  await expect(titles).toHaveCount(2);
});

test("on a wide screen, a filter opens as a dropdown and Escape closes it", async ({ page }) => {
  test.skip(env.JOB_SOURCES_ENABLED !== "1", "Needs the job list turned on (JOB_SOURCES_ENABLED=1 in .env.local).");
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page, await candidate());
  await page.goto("/sources?mode=hybrid");
  await expect(page.getByRole("region", { name: "Jobs for you" }).getByRole("listitem").getByRole("heading", { level: 3 })).toHaveText(["Pune Product Manager"]);
  const chip = page.getByRole("group", { name: "Filters" }).locator("summary", { hasText: "Work mode" });
  await expect(chip).toHaveText("Work mode: Hybrid");
  await chip.click();
  await expect(page.getByRole("group", { name: "Work mode" }).getByRole("radio", { name: "Hybrid" })).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("group", { name: "Work mode" })).toBeHidden();
});
