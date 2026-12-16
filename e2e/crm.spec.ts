import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { env, newUser, signIn } from "./helpers";

test("a candidate adds a referrer and a task to a job, then finishes the task", async ({ page }) => {
  const u = await newUser();
  const client = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  expect((await client.auth.signInWithPassword(u)).error).toBeNull();
  const r = await client.rpc("add_job", { p_title: "Product Manager", p_company: "Kite Labs", p_location: null, p_source_url: null, p_compensation: null, p_description: "", p_request_id: crypto.randomUUID() });
  expect(r.error).toBeNull();
  const jobId = (r.data as { job: { id: string } }).job.id;

  await signIn(page, u);
  await page.goto(`/jobs/${jobId}?tab=activity`);
  const people = page.getByRole("region", { name: "People" });
  await people.getByText("Add someone").click();
  await people.getByLabel("Name").fill("Priya Nair");
  await people.getByLabel("Email").fill("priya.n@example.com");
  await people.getByLabel("Role").selectOption("referrer");
  await people.getByRole("button", { name: "Add" }).click();
  await expect(page.getByText("Added to this job.")).toBeVisible();
  await expect(people).toContainText("Referrer: Not asked yet");
  // The summary names her; drafts on the Prepare tab can be addressed to her. Nothing is sent by Job Hunter.
  await expect(page.getByRole("group", { name: "Summary" })).toContainText("Priya Nair, Referrer");
  await page.goto(`/jobs/${jobId}?tab=prepare`);
  await expect(page.getByRole("link", { name: "Email Priya Nair", includeHidden: true }).first()).toHaveAttribute("href", /^mailto:priya\.n@example\.com\?/);
  await page.goto(`/jobs/${jobId}?tab=activity`);

  await people.getByText("Change").click();
  await people.getByLabel("Referral").selectOption("agreed");
  await people.getByRole("button", { name: "Save" }).click();
  await expect(people).toContainText("Referrer: Agreed to refer");

  const tasks = page.getByRole("region", { name: "Tasks" });
  await tasks.getByText("Add a task").click();
  await tasks.getByLabel("New task").fill("Send Priya my CV");
  await tasks.getByRole("button", { name: "Add task" }).click();
  await expect(tasks).toContainText("Send Priya my CV");

  // Track links to open tasks while there are some. Contacts are under Referrals in the main menu.
  await page.goto("/track");
  await page.getByRole("link", { name: "1 open task" }).click();
  await expect(page).toHaveURL(/\/tasks$/);
  await expect(page.getByRole("heading", { name: "Tasks", level: 1 })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Track", exact: true })).toHaveAttribute("aria-current", "true");
  await expect(page.getByText("Product Manager, Kite Labs")).toBeVisible();
  await page.getByRole("button", { name: /^Done\b.*Send Priya my CV/ }).click();
  await expect(page.getByText("Task done.")).toBeVisible();
  await expect(page.getByText("No open tasks.")).toBeVisible();

  await page.getByRole("link", { name: "← Track" }).click();
  await expect(page.getByRole("heading", { name: "Track", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: /open task/ })).toHaveCount(0);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Referrals" }).click();
  await expect(page.getByRole("heading", { name: "Referrals", level: 1 })).toBeVisible();
  await page.getByText("Add", { exact: true }).click();
  await page.getByRole("link", { name: "Add a contact" }).click();
  await page.getByRole("button", { name: "Add contact" }).waitFor();
  await page.getByRole("link", { name: "Cancel" }).click();
  await page.getByRole("link", { name: /^All contacts/ }).click();
  await page.getByRole("link", { name: "Priya Nair" }).click();
  await expect(page.getByRole("heading", { name: "Priya Nair" })).toBeVisible();
  await expect(page.getByText("Referrer: Agreed to refer")).toBeVisible();
});
