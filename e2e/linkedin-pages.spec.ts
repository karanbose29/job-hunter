import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { readPage, shareUrl } from "../extension/lib.js";
import { readShared } from "../src/lib/share";

// What the Chrome extension reads from a LinkedIn job page, in each of LinkedIn's layouts and at each
// window width, and what the share page then fills in. The pages are synthetic fixtures served in
// place of LinkedIn's address; no outside site is opened.
const LAYOUTS = [
  { name: "desktop job page", file: "desktop-job-view", url: "https://www.linkedin.com/jobs/view/4123456789/" },
  { name: "desktop search, the job beside the list", file: "desktop-search-panel", url: "https://www.linkedin.com/jobs/search/?currentJobId=4123456789&keywords=product%20manager" },
  { name: "desktop collections, the job beside the list", file: "desktop-search-panel", url: "https://www.linkedin.com/jobs/collections/recommended/?currentJobId=4123456789" },
  { name: "phone width", file: "mobile", url: "https://www.linkedin.com/jobs/view/4123456789/" },
  { name: "tablet width, signed out", file: "tablet", url: "https://in.linkedin.com/jobs/view/senior-product-manager-search-at-saffron-pay-4123456789" },
];
const WIDTHS = { desktop: { width: 1440, height: 900 }, tablet: { width: 820, height: 1180 }, phone: { width: 390, height: 844 } };

async function open(page: Page, file: string, url: string) {
  await page.route(/^https:\/\/([a-z]+\.)?linkedin\.com\//, (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: readFileSync(`fixtures/linkedin/${file}.html`, "utf8") }));
  await page.goto(url);
}
/** What the extension sends, read back as the share page reads it. */
async function shared(page: Page) {
  const sent = await page.evaluate(readPage);
  return { sent, shown: readShared(Object.fromEntries(new URL(shareUrl("https://job-hunter.tech", sent)).searchParams)) };
}

for (const layout of LAYOUTS) {
  for (const [width, size] of Object.entries(WIDTHS)) {
    test(`LinkedIn ${layout.name}, ${width} window: title and company come through`, async ({ page }) => {
      await page.setViewportSize(size);
      await open(page, layout.file, layout.url);
      const { sent, shown } = await shared(page);
      expect(sent).toMatchObject({ url: layout.url, role: "Senior Product Manager – Search", company: "Saffron Pay" });
      expect(sent.text).toMatch(/^(About the job\s+)?Own the Search roadmap/);
      expect(shown).toMatchObject({ title: "Senior Product Manager – Search", company: "Saffron Pay", source_url: layout.url, notAJob: null });
      expect(shown.description).toContain("Own the Search roadmap");
    });
  }
}

test("when LinkedIn renames its classes, the job's own card in the list and then the page's heading still name it", async ({ page }) => {
  await page.setViewportSize(WIDTHS.desktop);
  await open(page, "desktop-search-panel", LAYOUTS[1].url);
  const strip = (selector: string) => page.evaluate((s) => document.querySelectorAll(s).forEach((el) => el.removeAttribute("class")), selector);
  await strip("[class*='top-card']");
  // The other job's card comes first in the list; the address says which job is open.
  expect((await shared(page)).shown).toMatchObject({ title: "Senior Product Manager – Search", company: "Saffron Pay" });

  await open(page, "desktop-job-view", LAYOUTS[0].url);
  await strip("[class*='top-card']");
  expect((await shared(page)).sent).toMatchObject({ role: "Senior Product Manager – Search", company: "Saffron Pay" });
});

test("with nothing on the page naming the job, the tab title and then the job's number are used", async ({ page }) => {
  await page.setViewportSize(WIDTHS.desktop);
  await open(page, "desktop-job-view", LAYOUTS[0].url);
  await page.evaluate(() => document.querySelector("main")!.remove());
  expect((await shared(page)).shown).toMatchObject({ title: "Senior Product Manager – Search", company: "Saffron Pay" });

  await open(page, "desktop-search-panel", LAYOUTS[1].url);
  await page.evaluate(() => document.querySelector("main")!.remove());
  // "Recommended jobs for you" is the search, not the job: the share page offers to save it as "LinkedIn job 4123456789".
  expect((await shared(page)).shown).toMatchObject({ title: "", company: "", notAJob: null });
});
