import { expect, test } from "@playwright/test";
import { newUser, signIn } from "./helpers";

// What Android sends when a job is shared to the installed app: a GET to /share with the shared
// title, text and link. Synthetic wording; no real posting.
const shared = "/share?" + new URLSearchParams({ title: "", text: "Check out this job at Acme Pay: Senior Product Manager", url: "https://example.com/jobs/view/123" });

test("a job shared to Job Hunter is saved in one tap", async ({ page }) => {
  await signIn(page, await newUser());
  await page.goto(shared);
  await expect(page.getByRole("heading", { name: "Save this job", level: 1 })).toBeVisible();
  await expect(page.getByLabel("Job title *")).toHaveValue("Senior Product Manager");
  await expect(page.getByLabel("Company *")).toHaveValue("Acme Pay");
  await expect(page.getByLabel("Link")).toHaveValue("https://example.com/jobs/view/123");
  await page.getByRole("button", { name: "Save to board" }).click();
  await expect(page.getByRole("heading", { name: "Senior Product Manager", level: 1 })).toBeVisible();
  await expect(page.getByText("Acme Pay").first()).toBeVisible();
});

test("a page sent from a LinkedIn job is filled in from its tab title; an inbox is turned back", async ({ page }) => {
  await signIn(page, await newUser());
  await page.goto("/share?" + new URLSearchParams({ title: "Acme Pay hiring Senior Product Manager in Bengaluru, Karnataka, India | LinkedIn", text: "", url: "https://www.linkedin.com/jobs/view/4012345/" }));
  await expect(page.getByText("Filled in from the page's title. Check it, then save.")).toBeVisible();
  await expect(page.getByLabel("Job title *")).toHaveValue("Senior Product Manager");
  await expect(page.getByLabel("Company *")).toHaveValue("Acme Pay");
  await expect(page.getByLabel("Location")).toHaveValue("Bengaluru, Karnataka");

  await page.goto("/share?" + new URLSearchParams({ title: "", text: "", url: "https://www.naukri.com/mnjuser/inbox" }));
  await expect(page.getByRole("status")).toHaveText("This page does not look like a job on Naukri. Open the job itself, then send it again. Or fill in the job here.");
  await expect(page.getByLabel("Job title *")).toHaveValue("");
  await expect(page.getByLabel("Link")).toHaveValue("");
});

test("a job shared while signed out comes back after signing in", async ({ page }) => {
  const user = await newUser();
  await page.goto(shared);
  await expect(page).toHaveURL(/\/login\?next=/);
  await expect(page.getByText("Sign in to save the job you shared.")).toBeVisible();
  await page.getByLabel("Email").fill(user.email);
  await page.getByLabel("Password").fill(user.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/share\?/);
  await expect(page.getByLabel("Company *")).toHaveValue("Acme Pay");
});

test("the app can be installed and offers itself in the Share menu", async ({ request }) => {
  const res = await request.get("/manifest.webmanifest", { maxRedirects: 0 });
  expect(res.status()).toBe(200);
  const m = await res.json();
  expect(m).toMatchObject({ name: "Job Hunter", id: "/track", start_url: "/dashboard", display: "standalone", share_target: { action: "/share", method: "GET" } });
  for (const icon of m.icons) {
    const img = await request.get(icon.src, { maxRedirects: 0 });
    expect(img.status()).toBe(200);
    expect(img.headers()["content-type"]).toBe("image/png");
  }
});

test("the account menu explains how to share jobs from other apps", async ({ page }) => {
  await signIn(page, await newUser());
  // A new user is sent on to /profile; start from a settled page.
  await page.goto("/account");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Your profile and account" }).click();
  await page.getByRole("menuitem", { name: "Save jobs from other apps" }).click();
  await expect(page.getByRole("heading", { name: "Save jobs from other apps", level: 1 })).toBeVisible();
  await expect(page.getByText("Add to Home screen")).toBeVisible();
});
