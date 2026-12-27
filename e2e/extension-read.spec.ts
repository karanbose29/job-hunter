import { expect, test } from "@playwright/test";
import { previewRequest, readPage } from "../extension/lib.js";

// What the extension reads from each kind of job page, in a real browser. Every page here is
// synthetic, in the shape its board uses, and served locally: no outside site is opened.
const BULLETS = ["Own the merchant onboarding roadmap for small businesses", "5+ years of product management experience", "Write SQL to size problems and measure launches"];
const list = `<ul>${BULLETS.map((b) => `\n  <li>\n    <p>${b}</p>\n  </li>`).join("")}\n</ul>`;
const about = "<p>Acme Pay helps small shops take payments and run their books. You will join the merchant team in Pune and work with design, risk and sales every day on the first week a shop spends with us.</p>";
const ld = (description: string) => `<script type="application/ld+json">${JSON.stringify({ "@type": "JobPosting", title: "Product Lead", hiringOrganization: { name: "Acme Pay" }, jobLocation: { address: { addressLocality: "Pune" } }, description })}</script>`;
const nav = `<nav><ul><li>Our products and pricing</li><li>Help for customers</li></ul></nav>`;

const pages: Record<string, { url: string; html: string }> = {
  "listing data (Lever, Ashby, Naukri and others)": { url: "https://jobs.lever.co/acme/1", html: ld(about + list) },
  "listing data with its tags escaped": { url: "https://jobs.acme.example/1", html: ld((about + list).replace(/</g, "&lt;").replace(/>/g, "&gt;")) },
  "Workday: listing data in one line, the box on screen with bullets": { url: "https://acme.wd1.myworkdayjobs.com/Careers/job/1", html: `${ld(`${about}${list}`.replace(/<[^>]+>/g, " ").replace(/\s+/g, " "))}<div data-automation-id="jobPostingDescription">${about}${list}</div>` },
  "SmartRecruiters: microdata": { url: "https://jobs.smartrecruiters.com/Acme/1", html: `<main itemscope itemtype="http://schema.org/JobPosting"><h1 itemprop="title">Product Lead</h1><span itemprop="jobLocation"><meta itemprop="addressLocality" content="Pune"></span><span itemprop="hiringOrganization"><meta itemprop="name" content="Acme Pay"></span><div itemprop="description">${about}${list}</div></main>` },
  "Greenhouse: its own box and tab title": { url: "https://job-boards.greenhouse.io/acme/jobs/1", html: `<title>Job Application for Product Lead at Acme Pay</title><h1>Product Lead</h1><div class="job__location">Pune</div><div class="job__description">${about}${list}</div>` },
};

async function read(page: import("@playwright/test").Page, { url, html }: { url: string; html: string }) {
  await page.route("**/*", (r) => r.fulfill({ contentType: "text/html; charset=utf-8", body: `<!doctype html><body>${html}</body>` }));
  await page.goto(url);
  return page.evaluate(readPage);
}

for (const [name, p] of Object.entries(pages)) {
  test(`reads the job, one line per bullet: ${name}`, async ({ page }) => {
    const r = await read(page, p);
    expect(r).toMatchObject({ role: "Product Lead", company: "Acme Pay", place: "Pune", isJob: true });
    for (const b of BULLETS) expect(r.text.split("\n")).toContain(`• ${b}`);
  });
}

test("on any other careers page, reads the posting and not the menu around it", async ({ page }) => {
  const body = `${nav}<div><div><h2>About the role</h2>${about}<h2>Requirements</h2>${list}</div></div><footer>Read our cookie policy</footer>`;
  const r = await read(page, { url: "https://acme.example/careers/product-lead", html: body });
  expect(r.isJob).toBe(true);
  expect(r.text).toContain(`• ${BULLETS[1]}`);
  expect(r.text).not.toMatch(/pricing|cookie/);
  // The same words somewhere that is not a careers page, such as an email: read on a click, never by itself.
  expect((await read(page, { url: "https://mail.example/inbox/1", html: body })).isJob).toBe(false);
});

test("an ordinary page is not taken for a job, and a stray selected word does not replace the description", async ({ page }) => {
  expect(await read(page, { url: "https://bank.example/accounts", html: `${nav}<main><h1>Your accounts</h1>${about}</main>` })).toMatchObject({ isJob: false, text: "" });
  await read(page, pages["Greenhouse: its own box and tab title"]);
  await page.evaluate(() => getSelection()!.selectAllChildren(document.querySelector("h1")!));
  const r = await page.evaluate(readPage);
  expect(r.text).toBe("Product Lead");
  expect(previewRequest(r).descriptionText).toContain(`• ${BULLETS[0]}`);
});
