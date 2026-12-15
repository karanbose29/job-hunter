import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { env, newUser, signIn } from "./helpers";

test("the job page shows one next step, keeps its tab after saving, and asks how a card ended only when closing", async ({ page }) => {
  const u = await newUser();
  const client = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  expect((await client.auth.signInWithPassword(u)).error).toBeNull();
  const r = await client.rpc("add_job", { p_title: "Chief Revenue Officer", p_company: "Northwind Software", p_location: "Mumbai", p_source_url: null, p_compensation: null, p_description: "", p_request_id: crypto.randomUUID() });
  expect(r.error).toBeNull();
  const jobId = (r.data as { job: { id: string } }).job.id;

  await signIn(page, u);
  await page.goto(`/jobs/${jobId}`);
  // Saved: one orange button, and it opens the Prepare tab.
  await expect(page.locator("main .btn-primary:visible")).toHaveText(["Prepare application"]);
  const tabs = page.getByRole("navigation", { name: "Job sections" });
  await expect(tabs.getByRole("link", { name: "Overview" })).toHaveAttribute("aria-current", "page");

  await tabs.getByRole("link", { name: /^Activity/ }).click();
  await page.getByText("Add a note").click();
  await page.getByLabel("Note", { exact: true }).fill("Recruiter mentioned a Q1 start");
  await page.getByRole("button", { name: "Add note" }).click();
  await expect(page).toHaveURL(new RegExp(`/jobs/${jobId}\\?tab=activity&ok=`));
  await expect(page.getByRole("region", { name: "Notes" })).toContainText("Recruiter mentioned a Q1 start");

  await expect(page.getByLabel("Outcome, if closing")).toBeHidden();
  await page.getByLabel("Move to").selectOption("closed");
  await expect(page.getByLabel("Outcome, if closing")).toBeVisible();
  await expect(page.getByLabel("Note, if closing (optional)")).toBeVisible();
});
