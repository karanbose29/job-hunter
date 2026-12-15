import { expect, test } from "@playwright/test";
import { newUser } from "./helpers";
test("only the pressed button says Working", async ({ page }) => {
  const u = await newUser();
  // The reply is slowed down, so the moment the form is sending can be seen.
  await page.route("**/login**", async (r) => { if (r.request().method() === "POST") await new Promise((s) => setTimeout(s, 1500)); await r.fallback(); });
  for (const how of ["click", "enter"]) {
    await page.goto("/login");
    await page.getByLabel("Email").fill(u.email);
    await page.getByLabel("Password").fill("wrong-password-1");
    if (how === "click") await page.getByRole("button", { name: "Sign in", exact: true }).last().click(); else await page.getByLabel("Password").press("Enter");
    const btns = page.locator("main form button");
    await expect(btns.filter({ hasText: "Working…" })).toHaveCount(1);
    await expect(page.locator("main").getByRole("button", { name: "Create account" })).toBeDisabled();
    await expect(page.getByText("Email or password is incorrect.")).toBeVisible();
  }
  await page.getByLabel("Email").fill(u.email); await page.getByLabel("Password").fill("wrong-password-1");
  await page.locator("main").getByRole("button", { name: "Create account" }).click();
  await expect(page.locator("main").getByRole("button", { name: "Working…" })).toHaveCount(1);
  await expect(page.locator("main").getByRole("button", { name: "Sign in", exact: true })).toBeDisabled();
});

test("the sign-in page leads with Google and drops the header's Sign in link", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "Sign in to Job Hunter" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Sign in" })).toHaveCount(0);
  const google = page.getByRole("button", { name: "Continue with Google" });
  await expect(google.locator("svg")).toHaveCount(1);
  // Google comes before the email form.
  const [g, email] = await Promise.all([google.boundingBox(), page.getByLabel("Email").boundingBox()]);
  expect(g!.y).toBeLessThan(email!.y);
});
