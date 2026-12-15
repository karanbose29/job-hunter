import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { env, newUser, signIn } from "./helpers";

// Job Hunter's AI is off here, so the CV is written with the candidate's own AI app: copy, paste, check.
test("a candidate with no CV answers five questions and downloads a Word CV", async ({ page }) => {
  const u = await newUser();
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, u);
  await page.goto("/profile");
  await page.getByRole("link", { name: "Build my CV" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Build your CV" })).toBeVisible();
  const next = page.getByRole("button", { name: "Next", exact: true });
  const alert = page.locator("form").getByRole("alert");

  await next.click();
  await expect(alert).toContainText("Add your name.");
  await page.getByLabel("Your name").fill("Asha Example");
  await page.getByLabel("Job title and level").fill("Senior product manager");
  await next.click();

  await expect(page.getByRole("heading", { name: "Your work history" })).toBeFocused();
  await page.getByLabel("Job title").fill("Product Manager");
  await page.getByLabel("Company").fill("Acme Pay");
  // Dates are chosen from a month and a year list; a month alone is not enough.
  await page.getByLabel("Started month").selectOption("Jan");
  await page.getByLabel("What did you do?").fill("ran onboarding for merchants\nworked with 4 engineers, call me on +91 98765 43210");
  await next.click();
  await expect(alert).toContainText("Choose the year you started");
  await page.getByLabel("Started year").selectOption("2021");
  await page.getByRole("button", { name: "Add an earlier job" }).click();
  const second = page.getByRole("group", { name: "Job 2" });
  await second.getByLabel("Job title").fill("Analyst");
  await second.getByLabel("Company").fill("Beta Foods");
  await second.getByLabel("Started year").selectOption("2017");
  await second.getByLabel("Ended month").selectOption("Dec");
  await second.getByLabel("Ended year").selectOption("2020");
  await second.getByLabel("What did you do?").fill("made weekly sales reports");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await next.click();

  await page.getByLabel("Result 1").fill("Cut onboarding time from 9 days to 4 days");
  await expect(page.getByLabel("In which job?").first()).toContainText("Product Manager, Acme Pay");
  await next.click();
  await page.getByLabel("Education").fill("MBA, IIM Kozhikode, 2015 - 2017");
  await next.click();
  await page.getByLabel("Skills and tools").fill("SQL, Figma");
  // Nothing typed is lost by going back.
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.getByLabel("Education")).toHaveValue(/Kozhikode/);
  await next.click();
  await page.getByRole("button", { name: "Create the request" }).click();

  const request = await page.getByLabel("Request for your AI app").inputValue();
  expect(request).toContain("F1: Product Manager, Acme Pay, Jan 2021 - Present");
  for (const hidden of ["Asha", "98765"]) expect(request).not.toContain(hidden);
  await page.getByLabel("Paste the reply").fill("Sorry, I cannot do that.");
  await page.getByRole("button", { name: "Check and draft my CV" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "No JSON object found" })).toBeVisible();
  await page.getByLabel("Paste the reply").fill(JSON.stringify({
    roles: [
      { role: "R1", bullets: [{ text: "Ran merchant onboarding and cut its time from 9 days to 4 days", fact_ids: ["F2", "F4"] }, { text: "Led a team of 4 engineers", fact_ids: ["F3"] }] },
      { role: "R2", bullets: [{ text: "Made weekly sales reports", fact_ids: ["F6"] }] },
    ],
    skills: ["SQL", "Kubernetes"],
  }));
  await page.getByRole("button", { name: "Check and draft my CV" }).click();

  await expect(page).toHaveURL(/\/profile\?ok=/);
  await expect(page.getByText("Ran merchant onboarding and cut its time from 9 days to 4 days")).toBeVisible();
  await expect(page.getByText("Led a team")).toHaveCount(0);
  await page.getByRole("button", { name: /things to check/ }).click(); // a drawer on a phone
  await expect(page.locator("#checks-drawer").getByText(/in your own words/)).toBeVisible();
  await page.locator("#checks-drawer").getByRole("button", { name: "Close" }).click();
  // The questions have no city, so approval waits for one; the roles come from the job title.
  await expect(page.getByRole("list", { name: "Your roles" })).toContainText("Senior product manager");
  await page.getByRole("button", { name: "Approve profile" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Choose where you want to work." })).toBeVisible();
  await page.getByLabel("Locations", { exact: true }).fill("Pune");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Approve profile" }).click();
  await expect(page).toHaveURL(/\/(track|sources)/);

  const res = await page.request.get("/cv");
  expect(res.headers()["content-disposition"]).toContain("cv-asha-example.docx");
  const xml = strFromU8(unzipSync(new Uint8Array(await res.body()))["word/document.xml"]);
  for (const t of ["Asha Example", "EXPERIENCE", "Acme Pay", "Figma", "IIM Kozhikode"]) expect(xml).toContain(t);
  expect(xml).not.toContain("Kubernetes");
});

test("an old CV can be read into the form, and the page shows when the free build is used", async ({ page }) => {
  const u = await newUser();
  const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });
  await signIn(page, u);
  await page.goto("/profile/build");
  await page.getByLabel("Paste LinkedIn or an old CV").check();
  await page.getByLabel("CV file").setInputFiles({ name: "old.txt", mimeType: "text/plain", buffer: Buffer.from(readFileSync("fixtures/synthetic-cv.txt", "utf8")) });
  await expect(page.getByLabel("About, experience and skills")).not.toHaveValue("");
  await page.getByLabel("Your name").fill("Asha Example");
  await page.getByRole("button", { name: "Create the request" }).click();
  await expect(page.getByLabel("Request for your AI app")).toHaveValue(/MY LINES/);
  await page.getByRole("button", { name: "Change my answers" }).click();
  await expect(page.getByLabel("About, experience and skills")).not.toHaveValue("");

  const id = (await admin.auth.admin.listUsers({ perPage: 1000 })).data.users.find((x) => x.email === u.email)!.id;
  expect((await admin.from("accounts").update({ free_cv_builds_used: 1 }).eq("user_id", id)).error).toBeNull();
  page.on("dialog", (d) => d.accept()); // the form is not empty
  await page.goto("/profile/build");
  await expect(page.getByText("1 of 1 Free CV Build Used")).toBeVisible();
  // The file is kept as an upload, so its text can be used again.
  await page.getByLabel("Paste LinkedIn or an old CV").check();
  await page.getByRole("button", { name: "Use the CV I uploaded" }).click();
  await expect(page.getByLabel("About, experience and skills")).not.toHaveValue("");
});
