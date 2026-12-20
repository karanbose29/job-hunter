import mammoth from "mammoth";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { newUser, signIn } from "./helpers";

const JOB_DESCRIPTION = readFileSync("fixtures/sample-job.txt", "utf8");
const AI_REPLY = readFileSync("fixtures/sample-ai-reply.json", "utf8");
const EMPLOYER_URL = "https://careers.example.com/jobs/123";

test.describe.configure({ mode: "serial" });

let jobUrl = "";
let owner: { email: string; password: string };

test("a candidate goes from CV to a confirmed application", async ({ page, context }) => {
  // The employer site is stubbed so the test never leaves this machine.
  await context.route("https://careers.example.com/**", (r) => r.fulfill({ contentType: "text/html", body: "<h1>Employer site (stub)</h1>" }));
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  owner = await newUser();

  await test.step("sign in", () => signIn(page, owner));

  await test.step("upload the CV, review and approve the profile", async () => {
    await page.goto("/profile");
    await page.getByLabel(/CV file/).setInputFiles("fixtures/synthetic-cv.docx");
    await page.getByRole("button", { name: "Upload and read CV" }).click();
    await expect(page.getByRole("button", { name: "Approve profile" })).toBeVisible();
    await page.getByRole("button", { name: "Approve profile" }).click();
    // To matched jobs when job discovery is on, else to the board.
    await expect(page).toHaveURL(/\/(track|sources)/);
    await expect(page.getByText(/^Profile approved\. Your 30-day free period has started\./)).toBeVisible();
    // Once approved, the account menu offers the CV as a Word download.
    await page.getByRole("button", { name: "Your profile and account" }).click();
    const [menuCv] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: "Download CV" }).click()]);
    expect(menuCv.suggestedFilename()).toMatch(/^cv-.*\.docx$/);
  });

  await test.step("add the job", async () => {
    await page.goto("/jobs/new");
    await page.getByLabel("Job title *").fill("Product Manager - Merchant Growth");
    await page.getByLabel("Company *").fill("Acme Pay");
    await page.getByLabel("Location").fill("Bengaluru (Hybrid)");
    await page.getByLabel(/Link to the job/).fill(EMPLOYER_URL);
    await page.getByLabel("Job description").fill(JOB_DESCRIPTION);
    await page.getByRole("button", { name: "Save to board" }).click();
    await expect(page.getByText("Job saved to your board.")).toBeVisible();
    jobUrl = new URL(page.url()).pathname;
  });

  await test.step("run the fit check", async () => {
    await page.getByRole("button", { name: "Check fit" }).click();
    await expect(page.getByTestId("fit-score")).toHaveText(/\d+% (Strong|Partial|Low) match/);
    await expect(page.getByRole("heading", { name: /Strengths with evidence/ })).toBeHidden();
    await page.getByText("See strengths and gaps").click();
    await expect(page.getByRole("heading", { name: /Strengths with evidence \(\d+\)/ })).toBeVisible();
    await expect(page.getByRole("heading", { name: /Gaps \(\d+\)/ })).toBeVisible();
  });

  let requestId = "";
  await test.step("create and copy the request for the candidate's own AI app", async () => {
    // Saved: the job's one next step opens the Prepare tab, with the facts list folded until asked for.
    await page.getByRole("link", { name: "Prepare application" }).click();
    await expect(page).toHaveURL(/\?tab=prepare$/);
    await expect(page.getByRole("group", { name: /Facts to share/ })).toBeHidden();
    await page.getByText("Choose facts to share").click();
    await expect(page.getByRole("group", { name: /Facts to share/ })).not.toContainText(/\bF\d+\b/);
    await page.getByRole("button", { name: "Create request" }).click();
    await page.getByRole("button", { name: "Copy request" }).click();
    await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toContain("Product Manager - Merchant Growth");
    requestId = /REQUEST ID: ([0-9a-f-]{36})/.exec(copied)![1];
  });

  await test.step("paste the reply back; invented claims are flagged", async () => {
    await page.getByLabel(/Which app did you use/).selectOption("claude");
    // The AI app echoes the request id back, as the request asks it to.
    await page.getByLabel("Paste the reply").fill(AI_REPLY.replace("00000000-0000-4000-8000-000000000001", requestId));
    await page.getByRole("button", { name: "Check and import" }).click();
    await expect(page.getByRole("heading", { name: "Prepared documents" })).toBeVisible();
    // The sample reply turns "worked with 8 engineers" into "Led a team of 12": that line must not be pre-ticked.
    const inflated = page.getByRole("checkbox", { name: /Led a team of 12 engineers/ });
    await expect(inflated).not.toBeChecked();
  });

  await test.step("approve the faithful CV lines and download the complete CV as Word", async () => {
    // Nothing is pre-ticked: the candidate ticks the faithful line deliberately, next to the fact it came from.
    const faithful = page.getByRole("checkbox", { name: /cutting onboarding time from 9 days to 4 days/ });
    await expect(faithful).not.toBeChecked();
    await expect(page.getByText("From your CV: Owned the merchant onboarding roadmap").first()).toBeVisible();
    // The model's reason cites "F3": the candidate reads it without our internal fact id.
    await expect(page.getByText("This line of your CV shows the cut in onboarding time.").first()).toBeVisible();
    await expect(page.getByText(/\bF\d+\b/)).toHaveCount(0);
    await faithful.check();
    await page.getByRole("button", { name: "Approve ticked lines" }).click();
    await expect(page.getByRole("link", { name: "Wording sheet (Word)" }).first()).toBeVisible();
    const cvLink = page.getByRole("link", { name: "Complete CV (Word)" }).first();
    await expect(cvLink).toBeVisible();
    const [download] = await Promise.all([page.waitForEvent("download"), cvLink.click()]);
    expect(download.suggestedFilename()).toMatch(/^cv-.*\.docx$/);
    const bytes = readFileSync(await download.path());
    expect(bytes.subarray(0, 2).toString()).toBe("PK"); // a real Word (zip) file
    // The complete CV carries the accepted line in place of the original.
    const { value } = await mammoth.extractRawText({ buffer: bytes });
    expect(value).toMatch(/cutting onboarding time from 9 days to 4 days/);
  });

  await test.step("continue on the employer site; the card stays in Ready", async () => {
    await page.goto(jobUrl);
    const [employer] = await Promise.all([
      context.waitForEvent("page"),
      page.getByRole("button", { name: "Continue on employer site" }).click(),
    ]);
    await employer.waitForURL(EMPLOYER_URL);
    await employer.close();
    await page.reload();
    await expect(page.locator(".pill", { hasText: "Ready" })).toBeVisible();
  });

  await test.step("confirm submission; the card moves to Applied", async () => {
    await expect(page.getByText(/Did you submit your application for/)).toBeVisible();
    await page.getByRole("button", { name: "Submitted" }).click();
    await expect(page.locator(".pill", { hasText: "Applied" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Mark followed up" })).toBeVisible();
    await page.getByRole("navigation", { name: "Job sections" }).getByRole("link", { name: /^Activity/ }).click();
    await expect(page.getByText("You confirmed you submitted this application.")).toBeVisible();
    await page.getByRole("navigation", { name: "Job sections" }).getByRole("link", { name: /^Prepare/ }).click();
    // Submitting does not say which documents were used; the candidate marks them one by one.
    await expect(page.getByText("You marked this as used in your application")).toHaveCount(0);
    await page.getByRole("button", { name: "I used this in my application" }).first().click();
    await expect(page.getByText("Marked as used in your application.")).toBeVisible();
    await expect(page.getByText("You marked this as used in your application")).toHaveCount(1);
  });
});

test("another candidate cannot open that job", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, await newUser());
  const res = await page.goto(jobUrl);
  expect(res?.status()).toBe(404);
  const docs = await page.request.get(`${jobUrl}/edit`);
  expect(docs.status()).toBe(404);
  await context.close();
});

test("the owner can edit and then delete the job", async ({ page }) => {
  await signIn(page, owner);
  await page.goto(jobUrl);
  await page.getByRole("link", { name: "Edit or delete" }).click();
  await page.getByLabel("Job title *").fill("Senior Product Manager - Merchant Growth");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Job updated.")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Senior Product Manager - Merchant Growth");

  await page.getByRole("link", { name: "Edit or delete" }).click();
  await page.getByRole("checkbox", { name: /Yes, delete/ }).check();
  await page.getByRole("button", { name: "Delete job" }).click();
  await expect(page).toHaveURL(/\/track/);
  await expect(page.getByText("Job deleted.")).toBeVisible();
  await expect(page.getByText("Senior Product Manager - Merchant Growth")).toHaveCount(0);
});
