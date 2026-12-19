import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import { env, newUser, signIn } from "./helpers";

const opts = { auth: { persistSession: false } };
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_TEST_SECRET_KEY, opts);

/**
 * A candidate with an approved profile and three matched jobs whose fit % and pay are already
 * worked out: the best fit pays nothing stated, one pays in dollars, the weakest fit pays most in rupees.
 */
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
  const src = ok(await admin.from("job_sources").insert({ user_id, provider: "rss", board: "e2e-fit-sort", company: "E2E feed", feed_url: "https://feeds.example.com/fit-sort" }).select("id").single())!;
  const job = (i: number, title: string, fit: number, pay: { text: string; currency: string; max: number; home: boolean } | null) => ({
    user_id, source_id: src.id, external_id: `fs-${i}`, title, company: "Acme Pay", location: "Pune", workplace: "hybrid", url: `https://jobs.example.com/fs-${i}`, summary: "Own the roadmap.",
    // Newest first would put them in the order 1, 2, 3.
    first_seen_at: new Date(Date.now() - i * 60_000).toISOString(),
    compensation: pay?.text ?? null, pay_currency: pay?.currency ?? null, pay_year_max: pay?.max ?? null, pay_home: pay?.home ?? null,
    fit_pct: fit, fit_profile_version: pv.id,
    match_level: "meets", match_profile_version: pv.id,
    match: { method: "preferences_v3", level: "meets", criteria: [{ topic: "Role", result: "meets", note: "The title matches." }], to_check: 0, skills: [] },
  });
  ok(await admin.from("found_jobs").insert([
    job(1, "Weak Fit Product Manager", 20, { text: "₹40L - ₹55L", currency: "INR", max: 5_500_000, home: true }),
    job(2, "Dollar Product Manager", 50, { text: "$172K - $280K", currency: "USD", max: 280_000, home: false }),
    job(3, "Best Fit Product Manager", 85, null),
  ]));
  return u;
}

test("on a phone, Jobs shows fit % and pay on every card, best fit first, and sorts by pay from the URL", async ({ page }) => {
  test.skip(env.JOB_SOURCES_ENABLED !== "1", "Needs the job list turned on (JOB_SOURCES_ENABLED=1 in .env.local).");
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, await candidate());
  await page.goto("/sources");
  const cards = page.getByRole("region", { name: "Jobs for you" }).getByRole("listitem");
  const titles = cards.getByRole("heading", { level: 3 });
  await expect(titles).toHaveText(["Best Fit Product Manager", "Dollar Product Manager", "Weak Fit Product Manager"]);
  // Every card has its fit check (worked out from the posting's text, which is short here) and its pay.
  await expect(cards.getByTestId("card-fit")).toHaveCount(3);
  await expect(cards.getByTestId("card-pay")).toHaveText(["Pay: Not stated", "Pay: $172K - $280K · in USD, not converted", "Pay: ₹40L - ₹55L"]);

  const chip = page.getByRole("group", { name: "Filters" }).locator("summary", { hasText: "Sort" });
  await expect(chip).toHaveText("Sort: Best fit");
  await chip.click();
  const sheet = page.getByRole("group", { name: "Sort" });
  await expect(sheet).toBeInViewport({ ratio: 1 });
  await sheet.getByRole("radio", { name: "Highest pay" }).check();
  await sheet.getByRole("button", { name: "Apply" }).click();

  await expect(page).toHaveURL(/[?&]sort=pay(&|$)/);
  // Rupees first, then dollars (not converted), then no pay.
  await expect(titles).toHaveText(["Weak Fit Product Manager", "Dollar Product Manager", "Best Fit Product Manager"]);
  await expect(chip).toHaveText("Sort: Highest pay");
  await expect(page.getByText(/^Pay in INR comes first/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

  await page.goto("/sources?sort=newest");
  await expect(titles).toHaveText(["Weak Fit Product Manager", "Dollar Product Manager", "Best Fit Product Manager"]);
  await expect(page.getByRole("group", { name: "Filters" }).locator("summary", { hasText: "Sort" })).toHaveText("Sort: Newest");
});

test("on a wide screen, Hunt shows fit % and pay on every match, best fit first, and sorts by pay", async ({ page }) => {
  test.skip(env.JOB_SOURCES_ENABLED !== "1", "Needs the job list turned on (JOB_SOURCES_ENABLED=1 in .env.local).");
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page, await candidate());
  await page.goto("/hunt?view=matches");
  const cards = page.locator("li[id^='match-']");
  const titles = cards.getByRole("heading", { level: 2 });
  await expect(titles).toHaveText(["Best Fit Product Manager", "Dollar Product Manager", "Weak Fit Product Manager"]);
  await expect(cards.getByTestId("card-fit")).toHaveText(["Fit: 85% Strong match", "Fit: 50% Partial match", "Fit: 20% Low match"]);
  await expect(cards.getByTestId("card-pay")).toHaveText(["Pay: Not stated", "Pay: $172K - $280K · in USD, not converted", "Pay: ₹40L - ₹55L"]);

  const chip = page.getByRole("group", { name: "Order" }).locator("summary", { hasText: "Sort" });
  await expect(chip).toHaveText("Sort: Best fit");
  await chip.click();
  const panel = page.getByRole("group", { name: "Sort" });
  // Hunt is a list of the best jobs to prepare: no "Newest".
  await expect(panel.getByRole("radio")).toHaveCount(2);
  await panel.getByRole("radio", { name: "Highest pay" }).check();
  await panel.getByRole("button", { name: "Apply" }).click();

  await expect(page).toHaveURL(/[?&]sort=pay(&|$)/);
  await expect(titles).toHaveText(["Weak Fit Product Manager", "Dollar Product Manager", "Best Fit Product Manager"]);
});
