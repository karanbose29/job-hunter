import { expect, test, type Page } from "@playwright/test";
import { newUser, signIn } from "./helpers";

const phone = { viewport: { width: 390, height: 760 }, isMobile: true, hasTouch: true };
const SAFARI = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const bar = (page: Page) => page.getByRole("region", { name: "Install Job Hunter" });

/** Chrome's offer, as it arrives on a real Android phone. Returns whether the page stopped Chrome's own message. */
const offer = (page: Page, outcome: "accepted" | "dismissed") => page.evaluate((o) => {
  const e = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), { prompt: async () => { document.body.dataset.asked = "yes"; }, userChoice: Promise.resolve({ outcome: o }) });
  window.dispatchEvent(e);
  return e.defaultPrevented;
}, outcome);

test.describe("Android", () => {
  test.use(phone);

  test("the install bar stays through scrolling and page changes until closed, then stays away", async ({ page }) => {
    await page.goto("/");
    await expect(bar(page)).toHaveCount(0); // nothing until Chrome offers
    expect(await offer(page, "accepted")).toBe(true);
    await expect(bar(page)).toBeInViewport({ ratio: 1 });
    await page.waitForTimeout(8000); // longer than Chrome's own message lasts
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(bar(page)).toBeInViewport({ ratio: 1 });
    // At the end of the page the bar has its own space: the footer is above it.
    const [foot, top] = await page.evaluate(() => [document.querySelector("footer")!.getBoundingClientRect().bottom, document.querySelector(".install-bar")!.getBoundingClientRect().top]);
    expect(foot).toBeLessThanOrEqual(top + 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await page.getByRole("contentinfo").getByRole("link", { name: "Privacy" }).click();
    await expect(page).toHaveURL(/\/privacy/);
    await expect(bar(page)).toBeInViewport({ ratio: 1 });

    await page.getByRole("button", { name: "Close install message" }).click();
    await expect(bar(page)).toHaveCount(0);
    await page.reload();
    await offer(page, "accepted");
    await page.waitForTimeout(300);
    await expect(bar(page)).toHaveCount(0);
  });

  test("Install opens Chrome's question and the bar goes, whatever the answer", async ({ page }) => {
    for (const answer of ["accepted", "dismissed"] as const) {
      await page.goto("/");
      await page.evaluate(() => localStorage.clear());
      await page.reload();
      await offer(page, answer);
      await bar(page).getByRole("button", { name: "Install", exact: true }).click();
      await expect(bar(page)).toHaveCount(0);
      expect(await page.evaluate(() => document.body.dataset.asked)).toBe("yes");
    }
  });

  test("it makes way for a draft profile's own bar, and for the steps on the share page", async ({ page }) => {
    await signIn(page, await newUser());
    await page.goto("/profile");
    await page.getByLabel(/CV file/).setInputFiles("fixtures/synthetic-cv.docx");
    await page.getByRole("button", { name: "Upload and read CV" }).click();
    await expect(page.locator(".checks-bar")).toBeVisible();
    await offer(page, "accepted");
    await expect(bar(page)).toBeHidden();
    await page.goto("/share");
    await offer(page, "accepted");
    await expect(page.getByRole("button", { name: "Install app" })).toBeVisible();
    await expect(bar(page)).toHaveCount(0);
  });
});

test.describe("iPhone", () => {
  test.use({ ...phone, userAgent: SAFARI });

  test("the bar shows the steps, as iPhones have no install button for websites", async ({ page }) => {
    await page.goto("/");
    const how = bar(page).getByRole("button", { name: "Show how" });
    await how.click();
    const steps = page.getByRole("dialog", { name: "Add Job Hunter to your home screen" });
    await expect(steps).toBeInViewport({ ratio: 1 });
    await steps.getByRole("button", { name: "Close" }).click();
    await expect(steps).toBeHidden();
    await expect(how).toBeFocused();
  });
});

test("a computer does not get the bar", async ({ page }) => {
  await page.goto("/");
  await offer(page, "accepted");
  await page.waitForTimeout(300);
  await expect(bar(page)).toHaveCount(0);
});
