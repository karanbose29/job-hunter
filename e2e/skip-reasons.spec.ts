import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import { env, newUser, signIn } from "./helpers";

const opts = { auth: { persistSession: false } };
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_TEST_SECRET_KEY, opts);

/** A candidate with an approved profile and three equally strong matches, two at Swiggy. */
async function candidate() {
  const u = await newUser();
  const client = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, opts);
  const { data } = await client.auth.signInWithPassword(u);
  const user_id = data.user!.id;
  const ok = <T,>(r: { data: T; error: unknown }) => { expect(r.error).toBeNull(); return r.data; };
  const pv = ok(await admin.from("profile_versions").insert({
    user_id, version: 1, status: "approved", approved_at: new Date().toISOString(), preferences: {},
    data: { full_name: "Asha Example", headline: "Product manager", location: "Bengaluru", skills: ["SQL"], facts: [{ id: "F1", kind: "achievement", text: "Grew repeat orders 18% in a year" }] },
  }).select("id").single())!;
  ok(await admin.from("catalog_deliveries").upsert({ user_id, profile_version: pv.id, delivered_at: new Date().toISOString() }));
  const src = ok(await admin.from("job_sources").insert({ user_id, provider: "rss", board: "e2e-skip", company: "E2E feed", feed_url: "https://feeds.example.com/skip" }).select("id").single())!;
  const jobs = [["Senior Product Manager", "Swiggy", "2026-12-15"], ["Product Lead, Instamart", "Swiggy", "2026-12-14"], ["Product Manager, Payments", "CRED", "2026-12-13"]];
  ok(await admin.from("found_jobs").insert(jobs.map(([title, company, day], i) => ({
    user_id, source_id: src.id, external_id: `s-${i}`, title, company, location: "Bengaluru", url: `https://jobs.example.com/${i}`, summary: "",
    first_seen_at: `${day}T00:00:00Z`, match_level: "meets", match_profile_version: pv.id, fit_profile_version: pv.id,
    match: { method: "preferences_v3", level: "meets", criteria: [], to_check: 0, skills: ["SQL"] },
  }))));
  return u;
}

test("skipping a match asks why, sorts that company lower, and both can be taken back", async ({ page }) => {
  await signIn(page, await candidate());
  await page.goto("/hunt?view=matches");
  const titles = page.locator("li.card h2");
  await expect(titles).toHaveText(["Senior Product Manager", "Product Lead, Instamart", "Product Manager, Payments"]);

  await page.getByRole("button", { name: "Skip Senior Product Manager" }).click();
  const note = page.locator(".notice[role=status]").filter({ hasText: "Skipped Senior Product Manager at Swiggy." });
  await expect(note).toContainText("Why? (optional)");
  await expect(titles).toHaveText(["Product Lead, Instamart", "Product Manager, Payments"]);

  await note.getByRole("button", { name: "Not this company" }).click();
  const rule = page.locator(".notice[role=status]").filter({ hasText: "Jobs at Swiggy will sort lower." });
  await expect(rule).toBeVisible();
  await expect(titles).toHaveText(["Product Manager, Payments", "Product Lead, Instamart"]);
  await expect(page.locator("li.card").filter({ hasText: "Product Lead, Instamart" })).toContainText("Sorted lower: Swiggy");

  // Undo takes back the reason, and asks again.
  await rule.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".notice[role=status]")).toContainText("Why? (optional)");
  await expect(titles).toHaveText(["Product Lead, Instamart", "Product Manager, Payments"]);

  // Give it again, then remove it on the profile.
  await page.getByRole("button", { name: "Not this company" }).click();
  await expect(titles).toHaveText(["Product Manager, Payments", "Product Lead, Instamart"]);
  await page.goto("/profile");
  const list = page.getByRole("region", { name: "Sorted lower on Hunt" });
  await expect(list).toContainText("Jobs at Swiggy");
  await list.getByRole("button", { name: "Remove Jobs at Swiggy" }).click();
  await expect(page.locator(".notice[role=status]").filter({ hasText: "Removed." })).toBeVisible();
  await expect(list).toContainText("Nothing yet.");

  // Undo on a skip with no reason brings the match back.
  await page.goto("/hunt?view=matches");
  await page.getByRole("button", { name: "Skip Product Lead, Instamart" }).click();
  await page.locator(".notice[role=status]").getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".notice[role=status]")).toContainText("Back in your matches.");
  await expect(titles).toHaveText(["Product Lead, Instamart", "Product Manager, Payments"]);
});
