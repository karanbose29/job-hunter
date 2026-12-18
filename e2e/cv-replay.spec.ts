/** /admin, Learning: Run replay now reads stored CVs again on the server and shows only totals. Synthetic data only. */
import { execFileSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import { env, newUser, signIn } from "./helpers";

test("an admin runs the CV replay and sees the totals", async ({ page }) => {
  test.skip(!env.CRON_SECRET, "needs CRON_SECRET in .env.local");
  test.setTimeout(120_000);
  const sql = (q: string) => execFileSync("psql", [env.SUPABASE_TEST_DB_URL, "-At", "-v", "ON_ERROR_STOP=1", "-c", q]).toString().trim();
  sql(`insert into public.alert_cron_keys (key_hash) values (extensions.digest('${env.CRON_SECRET}', 'sha256')) on conflict do nothing`);
  const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });
  const boss = await newUser();
  const id = (await admin.auth.admin.listUsers({ perPage: 1000 })).data.users.find((x) => x.email === boss.email)!.id;
  sql(`insert into public.app_admins (user_id) values ('${id}')`);

  await signIn(page, boss);
  await page.goto("/admin?tab=learning");
  const card = page.getByRole("region", { name: "CV replay" });
  await card.getByRole("button", { name: "Run replay now" }).click();
  await expect(page.getByText(/^Replay done:/)).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("region", { name: "CV replay" })).toContainText("run by an admin");
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/replay.png`, fullPage: true });
});

test("the nightly replay route reaches its own secret check, not the sign-in page", async ({ request }) => {
  for (const path of ["/api/cron/cv-replay", "/api/cron/boards", "/api/cron/alerts"]) {
    const res = await request.get(path, { maxRedirects: 0 });
    expect(res.status(), path).toBe(401);
  }
});
