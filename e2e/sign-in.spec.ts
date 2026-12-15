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
