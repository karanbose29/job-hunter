import { expect, test } from "@playwright/test";
import { env, newUser, signIn } from "./helpers";

// A company with no public job board sends the candidate to the Google Alert builder on the same
// page, with the search set to that company, so the RSS link box is right under the Google button.
test("a company with no job board fills in the Google Alert below", async ({ page }) => {
  // The dev server reads the flag from .env.local or from its own environment.
  test.skip(env.JOB_SOURCES_ENABLED !== "1" && process.env.JOB_SOURCES_ENABLED !== "1", "Needs the job list turned on (JOB_SOURCES_ENABLED=1 in .env.local).");
  await signIn(page, await newUser());
  await page.goto("/sources");

  await page.getByText("Companies you want to work for").click();
  await page.getByRole("textbox", { name: "Companies" }).fill("Qzvx Nowhere Labs");
  await page.getByRole("button", { name: "Find their jobs" }).click();
  await page.getByRole("button", { name: "Set up a Google Alert for it" }).click({ timeout: 30_000 });

  const open = page.getByRole("link", { name: /Open pre-filled Google Alert/ });
  await expect(open).toBeFocused();
  await expect(open).toBeInViewport();
  const query = new URL((await open.getAttribute("href"))!).searchParams.get("q");
  expect(query).toBe('"Qzvx Nowhere Labs" (site:wellfound.com/jobs OR site:instahyre.com OR site:cutshort.io/job)');
  await expect(page.getByLabel("Paste Google Alert RSS link")).toBeVisible();

  // Removing the company leaves a role search, which needs a role again.
  await page.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByText("Choose a role and at least one place to look.")).toBeVisible();
});
