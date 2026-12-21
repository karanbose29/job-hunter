/** /admin, Sources: open catalog jobs with no or little description, by board. Synthetic data only. */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import { env, newUser, signIn } from "./helpers";

test("an admin sees which boards send jobs without descriptions", async ({ page }) => {
  const sql = (q: string) => execFileSync("psql", [env.SUPABASE_TEST_DB_URL, "-At", "-v", "ON_ERROR_STOP=1", "-c", q]).toString().trim();
  const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });
  const board = `srhealth${randomUUID().slice(0, 6)}`;
  const company = (await admin.from("catalog_companies").insert({ provider: "smartrecruiters", board, company: `Synthetic ${board}` }).select("id").single()).data!;
  const add = await admin.from("catalog_jobs").insert({ company_id: company.id, external_id: "x-1", title: "Analyst", company: `Synthetic ${board}`, url: `https://jobs.smartrecruiters.com/${board}/x-1` });
  expect(add.error).toBeNull();
  const boss = await newUser();
  const id = (await admin.auth.admin.listUsers({ perPage: 1000 })).data.users.find((x) => x.email === boss.email)!.id;
  sql(`insert into public.app_admins (user_id) values ('${id}')`);

  await signIn(page, boss);
  await page.goto("/admin?tab=sources");
  const card = page.getByRole("region", { name: "Catalog description health" });
  await expect(card).toBeVisible();
  const row = card.getByRole("row", { name: /^SmartRecruiters/ });
  await expect(row).toBeVisible();
  // At least the one synthetic job with no description.
  expect(Number((await row.getByRole("cell").nth(2).innerText()).replace(/,/g, ""))).toBeGreaterThanOrEqual(1);
  await admin.from("catalog_companies").delete().eq("id", company.id);
});
