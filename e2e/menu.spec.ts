import { expect, test } from "@playwright/test";
import { newUser, signIn } from "./helpers";

// The account menu at the top right holds Profile, Settings and Sign out, and works from the keyboard.
test("the account menu opens profile and settings, and signs out", async ({ page }) => {
  const user = await newUser();
  await signIn(page, user);
  // A new user lands on /hunt and is sent on to /profile; start from a settled page.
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

// Every signed-in page is reachable from the menus: the search pages sit in the top bar on wide
// screens and move into the account menu on a phone; the CV download and saved answers are always in it.
test("the menus link every page, on wide screens and on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page, await newUser());
  await page.goto("/account");
  await page.waitForLoadState("networkidle");
  const nav = page.getByRole("navigation", { name: "Main" });
  const button = nav.getByRole("button", { name: "Your profile and account" });
  // Find jobs is linked only while job discovery is on (JOB_SOURCES_ENABLED=1; off in CI).
  const discoveryOn = (await page.request.get("/sources", { maxRedirects: 0 })).status() === 200;
  if (!discoveryOn) await expect(nav.getByRole("link", { name: "Find jobs", exact: true })).toHaveCount(0);
  const pages: [string, RegExp, string][] = [
    ...(discoveryOn ? [["Find jobs", /\/sources$/, "Find jobs"] as [string, RegExp, string]] : []),
    ["Tasks", /\/tasks$/, "Tasks"],
    ["Contacts", /\/contacts$/, "Contacts"],
    ["Alerts", /\/alerts$/, "Alerts"],
    ["Add job", /\/jobs\/new$/, "Add a job"],
  ];

  await test.step("Hunt comes first, then Track", async () => {
    await expect(nav.getByRole("link").nth(1)).toHaveText("Hunt");
    await expect(nav.getByRole("link").nth(1)).toHaveAttribute("href", "/hunt");
    await expect(nav.getByRole("link").nth(2)).toHaveText("Track");
  });

  await test.step("wide: search pages in the top bar", async () => {
    for (const [label, url, heading] of pages) {
      await nav.getByRole("link", { name: label, exact: true }).click();
      await expect(page).toHaveURL(url);
      await expect(page.getByRole("heading", { name: heading, level: 1 })).toBeVisible();
    }
    // Hidden copies in the account menu are skipped by the keyboard.
    await button.focus();
    await page.keyboard.press("ArrowUp");
    await expect(page.getByRole("menuitem", { name: "Sign out" })).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(page.getByRole("menuitem", { name: "Settings" })).toBeFocused();
    await page.keyboard.press("Escape");
  });

  await test.step("CV and saved answers are in the account menu", async () => {
    // With no approved profile yet, the CV link goes to the profile page.
    await button.click();
    await page.getByRole("menuitem", { name: "Download CV (Word)" }).click();
    await expect(page).toHaveURL(/\/profile$/);
    await button.click();
    await page.getByRole("menuitem", { name: "Saved answers" }).click();
    await expect(page).toHaveURL(/\/answers$/);
  });

  await test.step("phone: search pages move into the account menu", async () => {
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(nav.getByRole("link", { name: "Tasks", exact: true })).toBeHidden();
    await expect(nav.getByRole("link", { name: "Hunt", exact: true })).toBeVisible();
    expect((await nav.boundingBox())!.height).toBeLessThan(70);
    await button.click();
    await page.getByRole("menuitem", { name: "Contacts" }).click();
    await expect(page).toHaveURL(/\/contacts$/);
  });
});
