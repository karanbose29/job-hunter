import { test, expect } from "@playwright/test";
import { env, newUser, signIn } from "./helpers";

test("a visitor drops a CV and sees matched roles without an account", async ({ page }) => {
  test.skip(env.JOB_SOURCES_ENABLED !== "1" || !env.CRON_SECRET, "Needs the job list turned on (JOB_SOURCES_ENABLED and CRON_SECRET in .env.local).");
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Know what's worth pursuing.");
  await expect(page.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");

  // A wrong file is refused in the page, without a request.
  await page.getByLabel("CV file").setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: Buffer.from("x") });
  await expect(page.getByRole("alert").filter({ hasText: "can't be read" })).toBeVisible();

  // The local job list may be empty (it is in CI), so the list itself is checked only when it has jobs.
  const answer = page.waitForResponse("**/api/trial/preview");
  await page.getByLabel("CV file").setInputFiles("fixtures/synthetic-cv.pdf");
  const res = await answer;
  expect(res.status()).toBe(200);
  const { matches } = await res.json();
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await expect(page.getByText("Senior Product Manager, Product Analyst")).toBeVisible();
  await expect(page.getByRole("region", { name: "Matched roles" }).getByRole("listitem")).toHaveCount(matches.length);
  await expect(page.getByRole("link", { name: "Create Free Account" })).toHaveAttribute("href", "/login");
  // Each role opens only after signing up, never the employer's site straight away.
  const roleLinks = page.getByRole("region", { name: "Matched roles" }).getByRole("link");
  await expect(roleLinks).toHaveCount(matches.length);
  for (const href of await roleLinks.evaluateAll((as) => as.map((a) => a.getAttribute("href")))) expect(href).toBe("/login?from=preview");
  await expect(page.getByText("asha.rao@example.com")).toHaveCount(0);

  await page.getByRole("button", { name: "Try another CV" }).click();
  await expect(page.getByRole("button", { name: "Choose your CV" })).toBeVisible();

  await page.goto("/login?from=preview");
  await expect(page.getByText("Create a free account to open these jobs.")).toBeVisible();
});

test("a visitor can watch the complete guide on the landing page", async ({ page }) => {
  await page.goto("/");
  const section = page.getByRole("region", { name: "See how it works (Under 2 minutes)" });
  const video = section.locator("video");
  await expect(video).toBeVisible();
  await expect(video).toHaveAttribute("src", "/tutorials/guide.mp4");
  await expect(video).toHaveAttribute("controls", "");
  const res = await page.request.get("/tutorials/guide.mp4");
  expect(res.status()).toBe(200);
});

test("signed-in candidates go straight to their dashboard", async ({ page }) => {
  await signIn(page, await newUser());
  await page.goto("/");
  await expect(page).toHaveURL(/\/(dashboard|profile)/); // the dashboard sends a new candidate on to their profile
});
