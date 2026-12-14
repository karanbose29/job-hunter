import { expect, test } from "@playwright/test";
import { newUser, signIn } from "./helpers";

// The account menu at the top right holds Dashboard, Profile, Settings and Sign out, and works from the keyboard.
test("the account menu opens profile and settings, and signs out", async ({ page }) => {
  const user = await newUser();
  await signIn(page, user);
  // A new user lands on the dashboard and is sent on to /profile; start from a settled page.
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
    await expect(page.getByRole("menuitem", { name: "Dashboard" })).toBeFocused();
    await page.keyboard.press("End");
    await expect(page.getByRole("menuitem", { name: "Sign out" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("menuitem", { name: "Dashboard" })).toBeFocused();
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

test("the theme follows the device until one is chosen, and the choice survives a reload", async ({ page }) => {
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const [light, dark] = ["rgb(255, 255, 255)", "rgb(14, 14, 16)"];
  await page.emulateMedia({ colorScheme: "light" });
  await signIn(page, await newUser());
  await page.goto("/account");
  await page.waitForLoadState("networkidle");
  expect(await background()).toBe(light);
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await background()).toBe(dark);

  const button = page.getByRole("button", { name: "Your profile and account" });
  await button.click();
  await expect(page.getByRole("menuitemradio", { name: "Match my device" })).toBeChecked();
  await page.getByRole("menuitemradio", { name: "Light" }).click();
  await expect(page.getByRole("menuitemradio", { name: "Light" })).toBeChecked();
  expect(await background()).toBe(light);

  // The saved choice is in place before React starts, so it holds with scripts still loading.
  await page.reload({ waitUntil: "commit" });
  await page.locator("body").waitFor();
  expect(await background()).toBe(light);
  await page.waitForLoadState("networkidle");
  expect(await background()).toBe(light);
  // No cookie: the privacy notice says the only cookies keep people signed in.
  expect((await page.context().cookies()).filter((c) => /theme/i.test(c.name))).toEqual([]);

  // By keyboard: End is Sign out, then up to the last theme icon.
  await button.focus();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await expect(page.getByRole("menuitemradio", { name: "Dark" })).toBeFocused();
  await page.keyboard.press("Enter");
  expect(await background()).toBe(dark);
  await page.getByRole("menuitemradio", { name: "Match my device" }).click();
  await page.emulateMedia({ colorScheme: "light" });
  expect(await background()).toBe(light);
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

// The main places are in the top bar; everything else is in the account menu, at every width.
test("the menus link every page, on wide screens and on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page, await newUser());
  await page.goto("/account");
  await page.waitForLoadState("networkidle");
  const nav = page.getByRole("navigation", { name: "Main" });
  const button = nav.getByRole("button", { name: "Your profile and account" });
  // Jobs is linked only while job discovery is on (JOB_SOURCES_ENABLED=1; off in CI).
  const discoveryOn = (await page.request.get("/sources", { maxRedirects: 0 })).status() === 200;
  const places = ["Hunt", "Referrals", ...(discoveryOn ? ["Jobs"] : []), "Track"];

  for (const width of [1280, 375, 360]) {
    await test.step(`top bar at ${width}px`, async () => {
      await page.setViewportSize({ width, height: 812 });
      await expect(nav.getByRole("link")).toHaveText(["", ...places]); // the logo comes first
      await expect(nav.getByRole("link", { name: "Job Hunter, home" })).toBeVisible();
      for (const name of places) await expect(nav.getByRole("link", { name, exact: true })).toBeInViewport({ ratio: 1 });
      expect((await nav.boundingBox())!.height).toBeLessThan(70);
    });
  }

  await test.step("the account button stays on screen on the narrowest phones", async () => {
    for (const width of [360, 320]) {
      await page.setViewportSize({ width, height: 812 });
      await expect(button).toBeInViewport({ ratio: 1 });
      await expect(nav.getByRole("link", { name: "Referrals", exact: true })).toBeInViewport({ ratio: 1 });
    }
    await page.setViewportSize({ width: 375, height: 812 });
  });

  await test.step("the current place is marked", async () => {
    // Adding a job is part of Track. (Track itself sends a new user on to their profile.)
    await page.goto("/jobs/new");
    await expect(nav.getByRole("link", { name: "Track", exact: true })).toHaveAttribute("aria-current", "true");
    await expect(nav.getByRole("link", { name: "Hunt", exact: true })).not.toHaveAttribute("aria-current");
    if (discoveryOn) {
      await nav.getByRole("link", { name: "Jobs", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Jobs", level: 1 })).toBeVisible();
    }
  });

  await test.step("the account menu holds the rest", async () => {
    const pages: [string, RegExp, string][] = [
      ["Notify me", /\/alerts$/, "Notify me"],
      ["Saved answers", /\/answers$/, "Saved answers"],
      ["Closed jobs", /\/track\/closed$/, "Closed jobs"],
    ];
    for (const [label, url, heading] of pages) {
      await button.click();
      await page.getByRole("menuitem", { name: label, exact: true }).click();
      await expect(page).toHaveURL(url);
      await expect(page.getByRole("heading", { name: heading, level: 1 })).toBeVisible();
    }
    // With no approved profile yet, the CV link goes to the profile page.
    await button.click();
    await page.getByRole("menuitem", { name: "Download CV (Word)" }).click();
    await expect(page).toHaveURL(/\/profile$/);
  });
});
