/** /admin, Learning: approve a heading from the review queue, then turn its rule off. Synthetic data only. */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import { env, newUser, signIn } from "./helpers";

test("an admin approves a heading from the learning queue and turns its rule off again", async ({ page }) => {
  const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });
  const idOf = async (email: string) => (await admin.auth.admin.listUsers({ perPage: 1000 })).data.users.find((x) => x.email === email)!.id;
  const sql = (q: string) => execFileSync("psql", [env.SUPABASE_TEST_DB_URL, "-At", "-v", "ON_ERROR_STOP=1", "-c", q]).toString().trim();
  const boss = await newUser();
  sql(`insert into public.app_admins (user_id) values ('${await idOf(boss.email)}')`);
  const heading = `Trade ${randomUUID().replace(/[^a-f]/g, "").slice(0, 6).padEnd(5, "q")} Knowhow`;
  for (let i = 0; i < 3; i++) {
    const u = await newUser();
    sql(`insert into public.learning_signals (user_id, signal_type, normalized_label, raw_display_label, source_meta) values ('${await idOf(u.email)}', 'cv_heading_unmatched', '${heading.toLowerCase()}', '${heading}', '{"file_ext":"pdf"}')`);
  }

  await signIn(page, boss);
  await page.goto("/admin?tab=learning&lt=cv_heading_unmatched");
  const queue = page.getByRole("region", { name: "To review" });
  const row = queue.getByRole("listitem").filter({ hasText: heading });
  await expect(row).toContainText("3 people");
  await row.getByLabel(`Section ${heading} starts`).selectOption("skills");
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/queue.png`, fullPage: true });
  await row.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText(`Approved "${heading}". It applies to the next CV read.`)).toBeVisible();
  await expect(page.getByRole("region", { name: "To review" }).getByRole("listitem").filter({ hasText: heading })).toHaveCount(0);

  await page.locator("summary", { hasText: "Rules in use" }).click();
  const rule = page.getByRole("listitem").filter({ hasText: `“${heading}”` });
  await expect(rule).toContainText("starts Skills");
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/rules.png`, fullPage: true });
  await rule.getByRole("button", { name: "Turn off" }).click();
  await expect(page.getByText("Rule turned off. It no longer applies.")).toBeVisible();
  await page.locator("summary", { hasText: "Rules in use" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: `“${heading}”` }).getByRole("button", { name: "Turn on" })).toBeVisible();

  await page.goto("/admin?tab=log");
  await expect(page.getByText(`Approved the learning label cv_heading_unmatched: ${heading} → skills`)).toBeVisible();
});
