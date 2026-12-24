import { chromium, expect, test, type Page } from "@playwright/test";
import { env, newUser, signIn } from "./helpers";

test.use({ viewport: { width: 393, height: 851 }, hasTouch: true, isMobile: true });

/** An invented CV with its name, headings and phone number letter-spaced, as design tools set them. */
async function spacedCv(): Promise<Buffer> {
  const b = await chromium.launch();
  const p = await b.newPage();
  await p.setContent(`<style>body{font:14px Helvetica}.s{letter-spacing:.35em}.w{letter-spacing:.14em}</style>
    <h1 class=s>TARA EXAMPLE</h1><p class=s>91-9000011122</p><p class=w>tara.example@example.test</p><p>Bengaluru</p>
    <h2 class=s>WORK EXPERIENCE</h2><p><b>Harbour Stone</b></p><p>Program Manager - Store Openings - Mar 2017 – Present Day</p>
    <ul><li>Opened 12 stores in 3 cities.</li></ul>
    <h2 class=s>EDUCATION</h2><p>B.Com, Synthetic College, 2014</p><h2 class=w>KEY SKILLS</h2><p>SQL, Excel, Jira</p>`);
  const pdf = await p.pdf();
  await b.close();
  return pdf;
}

async function upload(page: Page, name: string, mimeType: string, buffer: Buffer) {
  await page.goto("/profile");
  await page.getByLabel(/CV file/).setInputFiles({ name, mimeType, buffer });
  await page.getByRole("button", { name: "Upload and read CV" }).click();
  await expect(page.getByText("We read your CV")).toBeVisible();
}

/** The Go key as some Android keyboards send it: the key is not named, only the character arrives. */
async function goKey(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Unidentified", windowsVirtualKeyCode: 229 });
  await cdp.send("Input.dispatchKeyEvent", { type: "char", text: "\r", unmodifiedText: "\r", key: "Unidentified" });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Unidentified", windowsVirtualKeyCode: 229 });
}

test("a letter-spaced CV is read with the right name, phone, role and dates", async ({ page }) => {
  await signIn(page, await newUser());
  await upload(page, "cv.pdf", "application/pdf", await spacedCv());
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Tara Example", { ignoreCase: true });
  await expect(page.getByText("Phone: 91-9000011122")).toBeVisible();
  await expect(page.getByRole("region", { name: "Experience" })).toContainText("Harbour Stone");
  await expect(page.getByText("Years of experience not set")).toHaveCount(0);
});

test("on a phone, choosing preferences never approves the profile, and nothing covers Approve", async ({ page }) => {
  await signIn(page, await newUser());
  await upload(page, "cv.pdf", "application/pdf", await spacedCv());
  const approve = page.locator(".checks-bar").getByRole("button", { name: "Approve profile" });
  await expect(approve).toBeVisible();
  await expect(page.locator(".ask-launcher")).toBeHidden();

  // Roles and a location are chosen, so nothing else would stop an approval.
  await page.getByRole("combobox", { name: "Roles" }).fill("Program manager");
  await page.getByRole("option", { name: /^Program manager/ }).first().click();

  const locations = page.getByRole("combobox", { name: "Locations" });
  await locations.click();
  await locations.fill("Beng");
  await goKey(page);
  await page.waitForTimeout(1500);
  await expect(page).toHaveURL(/\/profile/);
  await expect(page.getByText("Profile approved")).toHaveCount(0);

  // Without the switched-off default button, the same key approves the profile: this is what it guards against.
  await page.evaluate(() => document.querySelector("#profile-form > button[disabled]")!.remove());
  await goKey(page);
  await expect(page.getByText("Profile approved")).toBeVisible();
  if (env.JOB_SOURCES_ENABLED !== "1") return;

  // Jobs starts from the place on the profile, ticked in the filter; clearing it shows every location.
  await expect(page.getByText(/^Showing Bengaluru, from your profile/)).toBeVisible();
  await page.getByRole("group", { name: "Filters" }).locator("summary", { hasText: "Location" }).click();
  const sheet = page.getByRole("group", { name: "Location" });
  await expect(sheet.getByRole("checkbox", { name: "Bengaluru" })).toBeChecked();
  await sheet.getByRole("checkbox", { name: "Bengaluru" }).uncheck();
  await sheet.getByRole("button", { name: "Apply" }).click();
  await expect(page).toHaveURL(/loc=all/);
  await expect(page.getByText(/^Showing .*from your profile/)).toHaveCount(0);
});

test("saving one section keeps what is left to check in the others", async ({ page }) => {
  await signIn(page, await newUser());
  await upload(page, "cv.txt", "text/plain", Buffer.from(["Tara Example", "sunny.days@example.test", "Skills", "SQL, Excel, Jira", "Interests", "Long walks and reading about trains"].join("\n")));
  const toCheck = page.getByRole("button", { name: /things? to check/ });
  const before = (await toCheck.textContent())!;
  await page.getByRole("button", { name: "Edit skills" }).click();
  await page.locator("[data-sec=skills]").getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
  await expect(toCheck).toHaveText(before);
  await toCheck.click();
  await expect(page.locator("#checks-drawer")).toContainText("Check your name");
});
