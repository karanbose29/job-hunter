import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "@playwright/test";
import { env, newUser, signIn } from "./helpers";

// Runs on its own with Job Hunter's AI on and Google stood in for by fake-gemini.mjs: see .github/workflows/ci.yml.
const on = process.env.HOSTED_CV_READ_ENABLED === "1";
const secret = process.env.CRON_SECRET ?? "";
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });

/** Invented. Its dates are written in a way the rules do not read. */
const HARD = ["Tara Example", "tara.example@example.test | +91 90000 11111", "Experience",
  "Program Manager, Harbour Stone", "04.2020 - Present", "- Opened 12 stores in 3 cities.",
  "Analyst, Kestrel Lending", "07.2016 - 03.2020", "- Built weekly sales reports.",
  "Education", "B.Com, Synthetic College, 2014", "Skills", "SQL, Excel"].join("\n");
const EASY = HARD.replace("04.2020", "Apr 2020").replace("07.2016 - 03.2020", "Jul 2016 - Mar 2020");

async function upload(page: Page, text: string) {
  await page.goto("/profile");
  await page.getByLabel(/CV file/).setInputFiles({ name: "cv.txt", mimeType: "text/plain", buffer: Buffer.from(text) });
  await page.getByRole("button", { name: "Upload and read CV" }).click();
  await expect(page.getByText("We read your CV and drafted")).toBeVisible();
}
const offer = (page: Page) => page.getByRole("region", { name: "Is a job missing?" });

test("nothing is offered while the feature is off", async ({ page }) => {
  test.skip(on, "Needs HOSTED_CV_READ_ENABLED unset.");
  await signIn(page, await newUser());
  await upload(page, HARD);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Tara Example");
  await expect(offer(page)).toHaveCount(0);
  await page.goto("/privacy");
  await expect(page.getByText("ask us to read it again")).toHaveCount(0);
});

test.describe("with the feature on", () => {
  test.skip(!on || secret.length < 32 || !process.env.NODE_OPTIONS?.includes("fake-gemini"), "Needs HOSTED_CV_READ_ENABLED=1, CRON_SECRET and fake-gemini.mjs.");
  test.use({ viewport: { width: 390, height: 844 } });
  const key = "\\x" + createHash("sha256").update(secret).digest("hex");
  test.beforeAll(async () => { expect((await admin.from("alert_cron_keys").upsert({ key_hash: key })).error).toBeNull(); });

  test("a CV with missed jobs is read again after the candidate agrees, and only its own words get in", async ({ page }) => {
    await signIn(page, await newUser());
    await upload(page, HARD);
    const box = offer(page);
    await expect(box).toContainText("without your email, phone number, links or your name where we know it");
    await box.getByRole("button", { name: "Read my CV again" }).click();
    const agree = box.getByRole("group", { name: "Agree to AI drafting" });
    await expect(agree).toContainText("reading the text of your CV");
    await agree.getByRole("button", { name: "Not now" }).click();
    await expect(page.getByText("We read your CV again")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

    await box.getByRole("button", { name: "Read my CV again" }).click();
    await agree.getByRole("button", { name: "Agree and read my CV" }).click();
    await expect(page.getByText("We read your CV again. Check each job")).toBeVisible({ timeout: 30_000 });
    await expect(box).toHaveCount(0);
    const jobs = page.getByRole("region", { name: "Experience" });
    for (const words of ["Program Manager", "Harbour Stone", "Kestrel Lending", "Opened 12 stores in 3 cities."]) await expect(jobs).toContainText(words);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Tara Example");
    for (const made of ["Invented Bank", "Chief Executive", "Telepathy"]) await expect(page.getByText(made)).toHaveCount(0);

    // The candidate still checks and approves it.
    await expect(page.getByRole("button", { name: "Remove Program manager" })).toBeVisible(); // filled in from the jobs just read
    await page.getByRole("combobox", { name: "Locations" }).fill("Pune");
    await page.getByRole("option", { name: /^Pune/ }).first().click();
    await page.locator(".checks-bar").getByRole("button", { name: "Approve profile" }).click();
    await expect(page.getByText("Profile approved.")).toBeVisible();
  });

  test("changes the candidate saved are replaced only after they say so", async ({ page }) => {
    await signIn(page, await newUser());
    await upload(page, HARD);
    await page.getByRole("button", { name: "Edit skills" }).click();
    await expect(offer(page).getByRole("button", { name: "Read my CV again" })).toBeDisabled();
    await page.getByRole("button", { name: "Remove Excel" }).click();
    await page.locator("[data-sec=skills]").getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Saved.")).toBeVisible();
    await offer(page).getByRole("button", { name: "Read my CV again" }).click();
    const ask = offer(page).getByRole("group", { name: "Replace your changes" });
    await expect(ask).toBeVisible();
    await ask.getByRole("button", { name: "Keep them" }).click();
    await expect(ask).toHaveCount(0);

    await offer(page).getByRole("button", { name: "Read my CV again" }).click();
    await ask.getByRole("button", { name: "Replace my changes" }).click();
    await offer(page).getByRole("button", { name: "Agree and read my CV" }).click();
    await expect(page.getByText("We read your CV again. Check each job")).toBeVisible();
    await expect(page.getByRole("region", { name: "Experience" })).toContainText("Kestrel Lending");
  });

  test("a CV that was read well gets no offer, and the privacy notice covers the feature", async ({ page }) => {
    await signIn(page, await newUser());
    await upload(page, EASY);
    await expect(page.getByRole("region", { name: "Experience" })).toContainText("Kestrel Lending");
    await expect(offer(page)).toHaveCount(0);
    await page.goto("/privacy#job-hunter-ai");
    await expect(page.getByText("ask us to read it again")).toBeVisible();
  });
});
