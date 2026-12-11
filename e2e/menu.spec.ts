import { expect, test } from "@playwright/test";
import { newUser, signIn } from "./helpers";

// The account menu at the top right holds Profile, Settings and Sign out, and works from the keyboard.
test("the account menu opens profile and settings, and signs out", async ({ page }) => {
  const user = await newUser();
  await signIn(page, user);
  // A new user lands on /track and is sent on to /profile; start from a settled page.
  await page.goto("/account");
  await page.waitForLoadState("networkidle");
  const nav = page.getByRole("navigation", { name: "Main" });
  const button = nav.getByRole("button", { name: "Your profile and account" });
  await expect(nav.getByRole("link", { name: "Profile" })).toHaveCount(0);

  await test.step("keyboard: open, move, close", async () => {
    await button.focus();
    await page.keyboard.press("ArrowDown");
    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    await expect(menu).toContainText(user.email);
    await expect(page.getByRole("menuitem", { name: "Profile" })).toBeFocused();
    await page.keyboard.press("End");
    await expect(page.getByRole("menuitem", { name: "Sign out" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("menuitem", { name: "Profile" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(button).toBeFocused();
    await expect(button).toHaveAttribute("aria-expanded", "false");
  });

  await test.step("links go to the profile and settings pages", async () => {
    await button.click();
    await page.getByRole("menuitem", { name: "Profile" }).click();
    await expect(page).toHaveURL(/\/profile/);
    await expect(page.getByRole("menu")).toBeHidden();
    await button.click();
    await page.getByRole("menuitem", { name: "Settings" }).click();
    await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
  });

  await test.step("sign out", async () => {
    await button.click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
  });
});

test("on a phone the top bar fits on one line and the menu stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, await newUser());
  await page.goto("/account");
  await page.waitForLoadState("networkidle");
  const nav = page.getByRole("navigation", { name: "Main" });
  const box = await nav.boundingBox();
  expect(box!.height).toBeLessThan(70);
  await nav.getByRole("button", { name: "Your profile and account" }).click();
  const menu = (await page.getByRole("menu").boundingBox())!;
  expect(menu.x).toBeGreaterThanOrEqual(0);
  expect(menu.x + menu.width).toBeLessThanOrEqual(375);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});
