import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import { env, newUser, signIn } from "./helpers";

/** Gives a synthetic user an approved profile with one current job. */
async function approvedProfile(u: { email: string; password: string }) {
  const opts = { auth: { persistSession: false } };
  const { data } = await createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, opts).auth.signInWithPassword(u);
  const { error } = await createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_TEST_SECRET_KEY, opts).from("profile_versions").insert({
    user_id: data.user!.id, version: 1, status: "approved", approved_at: new Date().toISOString(), preferences: { desired_roles: "Product manager" },
    data: {
      full_name: "Asha Rao", headline: "Product Manager", years_experience: 7, skills: ["SQL"],
      facts: [
        { id: "F1", kind: "experience", text: "Product Manager, Lumen Payments, Bengaluru, Jan 2021 - Present" },
        { id: "F2", kind: "achievement", text: "Was responsible for managing merchant onboarding, cutting time from 9 days to 4 days" },
        { id: "F3", kind: "achievement", text: "Worked on weekly reports for the category team" },
      ],
    },
  });
  expect(error).toBeNull();
}

// The profile reads like a CV and each section is edited in place; saving sends the same fields as before.
test("edit the draft profile in place, save it and approve it", async ({ page }) => {
  await signIn(page, await newUser());
  await page.goto("/profile");
  await page.getByLabel(/CV file/).setInputFiles("fixtures/synthetic-cv.docx");
  await page.getByRole("button", { name: "Upload and read CV" }).click();

  const experience = page.getByRole("region", { name: "Experience" });
  await test.step("roles are grouped with their lines", async () => {
    // Skills sit right under what the candidate is looking for, above the rest of the profile.
    await expect(page.getByRole("heading", { level: 2 }).filter({ hasText: /^(What you are looking for|Skills|Experience)$/ }))
      .toHaveText(["What you are looking for", "Skills", "Experience"]);
    await expect(experience.getByText("Senior Product Manager", { exact: true })).toBeVisible();
    await expect(experience.getByText("Lumen Payments, Bengaluru", { exact: true })).toBeVisible();
    await expect(experience.getByText("Jan 2021 to now")).toBeVisible();
  });

  await test.step("edit one role at a time: Cancel puts it back, Save keeps it", async () => {
    const editAnalyst = experience.getByRole("button", { name: "Edit Product Analyst, Northwind Retail, Mumbai" });
    await editAnalyst.click();
    // Only this role opens: its title, company, city and dates as fields, and its two lines.
    await expect(experience.getByLabel("Job title")).toHaveValue("Product Analyst");
    await expect(experience.getByLabel("Company")).toHaveValue("Northwind Retail");
    await expect(experience.getByLabel("City (optional)")).toHaveValue("Mumbai");
    await expect(experience.getByLabel("From month")).toHaveValue("Jul");
    await expect(experience.getByLabel("From year")).toHaveValue("2017");
    await expect(experience.getByLabel("To month")).toHaveValue("Dec");
    await expect(experience.getByLabel("To year")).toHaveValue("2020");
    await expect(experience.getByLabel("I work here now")).not.toBeChecked();
    await expect(experience.getByRole("textbox")).toHaveCount(5);
    await expect(experience.getByRole("button", { name: /^Edit (Product|Senior)/ })).toHaveCount(0);
    await experience.getByRole("button", { name: /Remove: Built SQL dashboards/ }).click();
    await experience.getByRole("button", { name: "Cancel" }).click();
    await expect(editAnalyst).toBeFocused();
    await expect(experience.getByText("Built SQL dashboards in Looker for category managers")).toBeVisible();
    await expect(page.getByText("Unsaved changes")).toHaveCount(0);

    await editAnalyst.click();
    await experience.getByRole("button", { name: /Remove: Built SQL dashboards/ }).click();
    await experience.getByRole("button", { name: "Undo" }).click();
    await expect(experience.getByRole("button", { name: /Remove: Built SQL dashboards/ })).toBeVisible();
    await experience.getByRole("button", { name: /Remove: Built SQL dashboards/ }).click();
    await experience.getByRole("button", { name: "Add a line" }).click();
    await page.keyboard.type("Wrote the weekly category report");
    await experience.getByRole("button", { name: "Save", exact: true }).click();
    await expect(experience.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
    await expect(editAnalyst).toBeFocused();
    await expect(experience.getByText("Built SQL dashboards")).toHaveCount(0);
    await expect(page.getByText("Unsaved changes")).toHaveCount(0);
  });

  await test.step("move a role with its ⋯ menu; it saves at once and stays after a reload", async () => {
    const order = () => experience.getByRole("button", { name: /^Edit (Product|Senior)/ }).evaluateAll((bs) => bs.map((b) => b.getAttribute("aria-label")));
    const analyst = "Product Analyst, Northwind Retail, Mumbai";
    await experience.getByRole("button", { name: `Move ${analyst}` }).click();
    const menu = experience.getByRole("menu", { name: `Move ${analyst}` });
    await expect(menu.getByRole("menuitem", { name: "Move to top" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(experience.getByRole("button", { name: `Move ${analyst}` })).toBeFocused();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter"); // Move to top
    await expect(experience.getByRole("status")).toContainText(`Moved ${analyst} to the top.`);
    await expect(experience.getByRole("button", { name: `Move ${analyst}` })).toBeFocused();
    await expect.poll(order).toEqual([`Edit ${analyst}`, "Edit Senior Product Manager, Lumen Payments, Bengaluru"]);
    await expect(page.getByText("Unsaved changes")).toHaveCount(0);
    await page.reload();
    await expect.poll(order).toEqual([`Edit ${analyst}`, "Edit Senior Product Manager, Lumen Payments, Bengaluru"]);
    await expect(experience.getByText("Wrote the weekly category report")).toBeVisible();
    await expect(experience.getByText("Built SQL dashboards")).toHaveCount(0);

    // Drag the other role back up by its handle; Undo puts the order back.
    const handle = experience.locator('[data-move="1"] .drag-handle');
    const from = (await handle.boundingBox())!;
    const top = (await experience.locator('[data-move="0"]').boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2, top.y + 10, { steps: 8 });
    await expect(experience.locator('[data-move="0"]')).toHaveClass(/drop-before/);
    await page.mouse.up();
    await expect(experience.getByRole("status")).toContainText("Moved Senior Product Manager, Lumen Payments, Bengaluru to the top.");
    await expect.poll(order).toEqual(["Edit Senior Product Manager, Lumen Payments, Bengaluru", `Edit ${analyst}`]);
    await experience.getByRole("button", { name: "Undo" }).click();
    await expect(experience.getByRole("status")).toContainText("Put back as it was.");
    await expect.poll(order).toEqual([`Edit ${analyst}`, "Edit Senior Product Manager, Lumen Payments, Bengaluru"]);
    await page.reload();
    await expect.poll(order).toEqual([`Edit ${analyst}`, "Edit Senior Product Manager, Lumen Payments, Bengaluru"]);
  });

  await test.step("edit preferences and save the draft", async () => {
    // Filled in from the CV's title and city.
    await expect(page.getByRole("list", { name: "Your roles" }).getByRole("listitem")).toHaveText([/^Product manager/, /^Senior product manager/]);
    await expect(page.getByRole("list", { name: "Your locations" })).toContainText("Bengaluru");
    const roles = page.getByLabel("Roles", { exact: true });
    await roles.fill("coo"); // a short form finds it
    await expect(page.getByRole("option").first()).toContainText("Chief operating officer");
    await roles.press("Enter"); // chooses, and must not approve
    await expect(page.getByText("Unsaved changes")).toBeVisible();
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page.getByText("Draft saved.")).toBeVisible();
    await expect(experience.getByText("Wrote the weekly category report")).toBeVisible();
    await expect(experience.getByText("Built SQL dashboards")).toHaveCount(0);
    await expect(page.getByRole("list", { name: "Your roles" }).getByText("Chief operating officer")).toBeVisible();
  });

  await test.step("approval is blocked without a name, then succeeds", async () => {
    await page.getByRole("button", { name: "Edit about you" }).click();
    await page.getByLabel("Full name").fill("");
    await page.getByRole("button", { name: "Approve profile" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Add your name." })).toBeVisible();
    await page.getByLabel("Full name").fill("Asha Rao");
    await page.getByRole("button", { name: "Approve profile" }).click();
    // To matched jobs when job discovery is on, else to the board.
    await expect(page).toHaveURL(/\/(track|sources)/);
    await page.goto("/profile");
    await expect(page.getByText(/Approved version 1/)).toBeVisible();
    // Skills sit right under what the candidate is looking for, above the rest of the profile.
    await expect(page.getByRole("heading", { level: 2 }).filter({ hasText: /^(What you are looking for|Skills|Experience)$/ }))
      .toHaveText(["What you are looking for", "Skills", "Experience"]);
    await expect(page.getByRole("region", { name: "Experience" }).getByText("Wrote the weekly category report")).toBeVisible();
  });

  await test.step("on the approved profile, change one line and it is saved straight away", async () => {
    const looking = page.getByRole("region", { name: "What you are looking for" });
    const search = looking.getByRole("combobox", { name: "Roles" });
    // The page has only just loaded: on a slow machine a click can come before its script is ready.
    await expect(async () => {
      if (!(await search.isVisible())) await looking.getByRole("button", { name: /^Roles/ }).click();
      await expect(search).toBeFocused({ timeout: 1_000 });
    }).toPass();
    await page.getByRole("option", { name: /^Chief executive officer/ }).click();
    await page.keyboard.press("Escape"); // closes the list
    await page.keyboard.press("Escape"); // leaves without saving
    const roles = looking.getByRole("button", { name: /^Roles.*Senior product manager/ });
    await expect(roles).toBeFocused();
    await expect(looking.getByText("Chief executive officer")).toHaveCount(0);
    await roles.click();
    await looking.getByRole("button", { name: "Remove Senior product manager" }).click();
    await search.fill("general man");
    await page.keyboard.press("Enter");
    await search.fill("operations WIZARD"); // not on the list: Other carries it over, and it is tidied when added
    await page.getByRole("option", { name: /Other: use/ }).click();
    await expect(looking.getByLabel("Type a job title")).toHaveValue("operations WIZARD");
    await looking.getByRole("button", { name: "Save" }).click(); // saved without pressing Add
    await expect(looking.getByText("Roles saved.")).toBeVisible();
    await looking.getByRole("button", { name: /^Work arrangement/ }).click();
    await looking.getByLabel("Work arrangement").selectOption("hybrid");
    await looking.getByRole("button", { name: "Save" }).click();
    await expect(looking.getByText("Work arrangement saved.")).toBeVisible();

    await looking.getByRole("button", { name: /^Locations/ }).click();
    await page.getByRole("option", { name: /^United States/ }).click();
    await page.getByRole("option", { name: "Austin" }).click();
    await looking.getByRole("button", { name: "Back" }).click();
    await page.getByRole("option", { name: /^Delhi NCR/ }).click();
    await looking.getByRole("button", { name: "Save" }).click();
    await expect(looking.getByText("Locations saved.")).toBeVisible();

    await looking.getByRole("button", { name: /^Expected salary/ }).click();
    await looking.getByLabel("From").selectOption({ label: "₹30 LPA" });
    await looking.getByLabel("To", { exact: true }).selectOption({ label: "₹35 LPA" });
    await expect(looking.getByText(/Pay in other currencies is not converted/)).toBeVisible();
    await looking.getByRole("button", { name: "Save" }).click();
    await expect(looking.getByText("Expected salary saved.")).toBeVisible();

    await looking.getByRole("button", { name: /^Notice period/ }).click();
    await looking.getByLabel("Notice period", { exact: true }).selectOption("Other");
    await looking.getByLabel("Type your notice period").fill("45 days");
    await looking.getByRole("button", { name: "Save" }).click();
    await expect(looking.getByText("Notice period saved.")).toBeVisible();
    await page.reload();
    await expect(page.getByText(/Approved version 6/)).toBeVisible();
    for (const shown of [/Austin, Delhi NCR/, /₹30–35 LPA/, /45 days/]) await expect(looking.getByRole("button", { name: shown })).toBeVisible();
    await expect(looking.getByRole("button", { name: /General manager, Operations wizard/ })).toBeVisible();
    await expect(looking.getByRole("button", { name: /Hybrid/ })).toBeVisible();
    await expect(page.getByRole("region", { name: "Experience" }).getByText("Wrote the weekly category report")).toBeVisible();
  });

  await test.step("on the approved profile, change skills with built-in tags and typed ones", async () => {
    const skills = page.getByRole("region", { name: "Skills" });
    await skills.getByRole("button", { name: "Edit skills" }).click();
    const box = skills.getByLabel("Add a skill");
    await expect(box).toBeFocused();
    await box.fill("negot");
    await page.getByRole("option", { name: "Negotiation", exact: true }).click();
    await box.fill("Contract farming");
    await box.press("Enter"); // nothing in the list, so Enter means Other
    const other = skills.getByLabel("Type a skill");
    await expect(other).toHaveValue("Contract farming");
    await other.fill("power bi, Contract farming");
    await other.press("Enter");
    const chosen = skills.getByRole("list", { name: "Your skills" });
    await expect(chosen.getByText("Power BI", { exact: true })).toBeVisible(); // the built-in spelling
    await skills.getByRole("button", { name: "Remove Contract farming" }).click();
    await box.fill("budgeting");
    await box.press("Enter");
    await skills.getByRole("button", { name: "Save skills" }).click();
    await expect(skills.getByText("Skills saved.")).toBeVisible();
    await page.reload();
    await expect(page.getByText(/Approved version 7/)).toBeVisible();
    for (const s of ["Negotiation", "Power BI", "Budgeting"]) await expect(skills.getByText(s, { exact: true })).toBeVisible();
    await expect(skills.getByText("Contract farming")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /General manager, Operations wizard/ })).toBeVisible();
  });
});

test("on a phone, the checklist opens from the bottom bar", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, await newUser());
  await page.goto("/profile");
  await page.getByRole("button", { name: "Fill in by hand" }).click();
  const toggle = page.getByRole("button", { name: /things? to check/ });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#checks-drawer").getByText("Add your name.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(await sideways()).toBeLessThanOrEqual(0);

  // The lists fit a phone, and opening one does not send or lose anything.
  await page.getByRole("combobox", { name: "Locations" }).click();
  await page.getByRole("option", { name: /^United States/ }).click();
  await page.getByRole("option", { name: "San Jose and Silicon Valley" }).click();
  expect(await sideways()).toBeLessThanOrEqual(0);
  await expect(page.getByRole("list", { name: "Your locations" }).getByText("San Jose and Silicon Valley")).toBeVisible();
});

test("Upload a different CV opens the picker, and the new CV replaces the draft", async ({ page }) => {
  await signIn(page, await newUser());
  await page.goto("/profile");
  await page.getByLabel(/CV file/).setInputFiles("fixtures/synthetic-cv.docx");
  await page.getByRole("button", { name: "Upload and read CV" }).click();
  await expect(page.getByText("We read your CV")).toBeVisible();

  const text = ["Rohan Desai", "Support Lead", "rohan.desai@example.com", "Experience", "Support Lead, Juniper Lane, Pune, Jan 2020 - Present", "• Ran phone support", "Core Leadership Capabilities", "Excel, Jira"].join("\n");
  const replace = async () => {
    const choose = page.getByRole("button", { name: "Choose your CV" });
    await expect(choose).toBeFocused();
    await expect(choose).toBeInViewport();
    await page.getByLabel(/CV file/).setInputFiles({ name: "other.txt", mimeType: "text/plain", buffer: Buffer.from(text) });
    await page.getByRole("button", { name: "Upload and read CV" }).click();
  };
  const about = page.getByRole("heading", { level: 1 });

  await page.getByRole("complementary", { name: "Before you approve" }).getByRole("button", { name: "Upload a different CV" }).click();
  await replace();
  await expect(about).toHaveText("Rohan Desai");
  await expect(page.getByRole("region", { name: "Skills" }).getByText("Jira")).toBeVisible();

  // On a phone the same choice is in the list that opens from the bottom bar.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: /to check/ }).click();
  await page.getByRole("button", { name: "Upload a different CV" }).click();
  await expect(page.locator("#checks-drawer")).toHaveCount(0);
  await replace();
  await expect(about).toHaveText("Rohan Desai");
});

// No AI is set up here, so the candidate's own words are merged as written.
test("improve an approved CV, check the changes, save and download it", async ({ page }) => {
  const u = await newUser();
  await approvedProfile(u);
  await signIn(page, u);
  await page.goto("/profile");
  await page.getByRole("button", { name: "Improve Existing CV" }).click();
  const panel = page.getByRole("region", { name: "Improve your CV" });
  await expect(panel.getByRole("heading", { name: "Improve your CV" })).toBeFocused();

  await panel.getByRole("button", { name: "Show changes" }).click();
  await expect(panel.getByRole("alert")).toContainText("Nothing to update yet");
  await panel.getByRole("radio", { name: "I have a job that is not on my CV" }).check();
  await panel.getByLabel("Job title").fill("Head of Product");
  await panel.getByLabel("Employer", { exact: true }).fill("Kite Labs");
  await panel.getByLabel("Started month").selectOption("Jan");
  await panel.getByLabel("Started year").selectOption("2024");
  await panel.getByLabel("When did you leave Lumen Payments, Bengaluru? month").selectOption("Dec");
  await panel.getByLabel("When did you leave Lumen Payments, Bengaluru? year").selectOption("2023");
  await panel.getByLabel("What did you do and achieve there?").fill("Launched a UPI checkout used by 40 merchants");
  await panel.getByRole("checkbox").nth(1).check(); // the first suggested skill, after "I work here now"
  await panel.getByLabel("Other new skills or tools").fill("Figma");
  await panel.getByLabel(/Certifications/).fill("Certified Scrum Product Owner, 2025\nHelped with hiring");
  await panel.getByRole("button", { name: "Show changes" }).click();

  const check = page.getByRole("region", { name: "Check the changes" });
  for (const s of ["Head of Product", "Kite Labs, Jan 2024 to now", "Launched a UPI checkout used by 40 merchants", "Figma", "Certified Scrum Product Owner, 2025", "Helped with hiring"]) await expect(check).toContainText(s);
  await expect(page.getByText("Approved version 1")).toBeVisible(); // nothing is saved yet
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

  const file = page.waitForEvent("download");
  await check.getByRole("button", { name: "Apply Changes to Profile & Download DOCX" }).click();
  expect((await file).suggestedFilename()).toBe("cv-asha-rao.docx");
  await expect(page.getByRole("heading", { name: "Your CV is updated" })).toBeFocused();
  await expect(page.getByText("Approved version 2")).toBeVisible();
  const experience = page.getByRole("region", { name: "Experience" });
  await expect(experience.getByText("Jan 2021 to Dec 2023")).toBeVisible();
  await expect(experience.getByText("Jan 2024 to now")).toBeVisible();
});

test("lines not under a role get a role of their own", async ({ page }) => {
  await signIn(page, await newUser());
  await page.goto("/profile");
  const cv = ["Asha Rao", "Product Manager", "Pune | asha.rao@example.com", "", "Experience",
    "Partner, search fund work on the side",
    "Product Manager, Lumen Payments, Pune, Jan 2021 - Present", "Owned the onboarding roadmap"].join("\n");
  await page.getByLabel(/CV file/).setInputFiles({ name: "cv.txt", mimeType: "text/plain", buffer: Buffer.from(cv) });
  await page.getByRole("button", { name: "Upload and read CV" }).click();
  const experience = page.getByRole("region", { name: "Experience" });
  await page.getByRole("button", { name: "Go to it" }).filter({ hasText: "Go to it" }).last().click();
  await expect(experience.getByText("These lines are not under a role.")).toBeVisible();
  await experience.getByRole("button", { name: "Add the role they belong to" }).click();
  await expect(experience.getByLabel("Job title")).toBeFocused();
  await page.keyboard.type("Partner");
  await experience.getByRole("button", { name: "Save", exact: true }).click();
  await expect(experience.getByRole("alert")).toHaveText("Add the company.");
  await expect(experience.getByLabel("Company")).toBeFocused();
  await page.keyboard.type("Example Search Fund");
  await experience.getByLabel("City (optional)").fill("Pune");
  await experience.getByRole("button", { name: "Save", exact: true }).click();
  await expect(experience.getByRole("alert")).toHaveText("Choose the year you started.");
  await expect(experience.getByLabel("From year")).toBeFocused();
  await experience.getByLabel("From month").selectOption("Jan");
  await experience.getByLabel("From year").selectOption("2024");
  await experience.getByLabel("I work here now").check();
  await expect(experience.getByLabel("To year")).toBeDisabled();
  await experience.getByRole("button", { name: "Save", exact: true }).click();
  await expect(experience.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
  await expect(experience.getByRole("button", { name: "Edit Partner, Example Search Fund, Pune" })).toBeFocused();
  await expect(page.getByText("Some experience lines are not under a role.")).toHaveCount(0);
});

test("a CV with each role on three lines reads as separate roles and education entries, and a draft can be discarded", async ({ page }) => {
  await signIn(page, await newUser());
  await page.goto("/profile");
  // Invented, in the layout of a real CV: title, then "Employer | City", then dates; two roles have no lines.
  const cv = ["Asha Rao", "Operations leader", "Delhi | asha.rao@example.com", "", "Experience",
    "Head of Operations", "Example Apparel Ltd | Delhi, India", "Nov 2018 - Present", "• Built the team from 3 to 150 people",
    "Advisor", "Example Advisory | Delhi, India", "Advised two founders on sourcing",
    "Global Director - Merchandising & Product", "Example Academies | Delhi, India",
    "Example Academies is a social enterprise running low-cost schools in the K12 space.", "Feb 2017 – Mar 2019",
    "• Responsible for end-to-end sourcing",
    "Plant Operations", "Example Power S.A. | Athens, Greece", "May 2008 - Jul 2008",
    "Sales & Marketing", "Example Travels Limited | Agra, India", "Sep 2004 - Apr 2006", "",
    "Education", "Example Business School, Singapore", "Master of Business Administration (MBA), Finance", "Example University", "Bachelors in Engineering (B.E), Production (2006 - 2010)", "2012 - 2013",
    "", "Skills", "Operations, Hiring"].join("\n");
  await page.getByLabel(/CV file/).setInputFiles({ name: "cv.txt", mimeType: "text/plain", buffer: Buffer.from(cv) });
  await page.getByRole("button", { name: "Upload and read CV" }).click();
  const experience = page.getByRole("region", { name: "Experience" });
  await expect.poll(() => experience.getByRole("button", { name: /^Edit / }).evaluateAll((bs) => bs.map((b) => b.getAttribute("aria-label")))).toEqual([
    "Edit Head of Operations, Example Apparel Ltd, Delhi, India", "Edit Global Director - Merchandising & Product, Example Academies, Delhi, India", "Edit Plant Operations, Example Power S.A., Athens, Greece", "Edit Sales & Marketing, Example Travels Limited, Agra, India",
  ]);
  await expect(experience.getByText("May 2008 to Jul 2008")).toBeVisible();
  // The line about the employer, between its company and its dates, stays under that role.
  await expect(experience.getByRole("listitem").filter({ hasText: "Example Academies is a social enterprise" })).toBeVisible();
  const education = page.getByRole("region", { name: "Education and certifications" });
  await expect(education.getByText("2012 to 2013")).toBeVisible();
  await expect(education.getByText("2006 to 2010")).toBeVisible();

  await test.step("change a role's dates in its fields; a wrong date is refused", async () => {
    await experience.getByRole("button", { name: "Edit Plant Operations, Example Power S.A., Athens, Greece" }).click();
    await experience.getByLabel("To year").selectOption("2007");
    await experience.getByRole("button", { name: "Save", exact: true }).click();
    await expect(experience.getByRole("alert")).toHaveText("The end date is before the start date.");
    await expect(experience.getByLabel("To year")).toBeFocused();
    await experience.getByLabel("To month").selectOption("Aug");
    await experience.getByLabel("To year").selectOption("2008");
    await experience.getByRole("button", { name: "Save", exact: true }).click();
    await expect(experience.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
    await expect(experience.getByText("May 2008 to Aug 2008")).toBeVisible();
    await expect(experience.getByRole("button", { name: "Edit Plant Operations, Example Power S.A., Athens, Greece" })).toBeFocused();
    await page.reload();
    await expect(experience.getByText("May 2008 to Aug 2008")).toBeVisible();
    await expect(experience.getByRole("button", { name: /^Edit / })).toHaveCount(4);
  });

  await test.step("(+) starts a new role from a line the reader put under another role", async () => {
    await experience.getByRole("button", { name: "Edit Head of Operations, Example Apparel Ltd, Delhi, India" }).click();
    await experience.getByRole("button", { name: "Start a new role here: Advisor" }).click();
    await expect(experience.getByRole("status").filter({ hasText: "A new role starts from that line." })).toBeVisible();
    await expect(experience.getByLabel("Job title")).toHaveValue("Advisor");
    await expect(experience.getByLabel("Company")).toHaveValue("Example Advisory");
    await expect(experience.getByLabel("City (optional)")).toHaveValue("Delhi, India");
    await expect(experience.getByRole("textbox", { name: "What you did" })).toHaveCount(1);
    await experience.getByLabel("From year").selectOption("2020");
    await experience.getByLabel("To year").selectOption("2021");
    await experience.getByRole("button", { name: "Save", exact: true }).click();
    await expect(experience.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
    await expect(experience.getByText("2020 to 2021")).toBeVisible();
    await page.reload();
    await expect(experience.getByRole("button", { name: /^Edit / })).toHaveCount(5);
    await expect(experience.getByRole("button", { name: "Edit Advisor, Example Advisory, Delhi, India" })).toBeVisible();
    await expect(experience.getByRole("listitem").filter({ hasText: "Advised two founders on sourcing" })).toBeVisible();
  });

  await test.step("education entries are edited as fields", async () => {
    await education.getByRole("button", { name: "Edit education" }).click();
    await expect(education.getByLabel("School, college or university").first()).toHaveValue("Example Business School, Singapore");
    await expect(education.getByLabel("Degree, course or certificate").first()).toHaveValue("Master of Business Administration (MBA), Finance");
    await expect(education.getByLabel("From year").first()).toHaveValue("2012");
    await expect(education.getByLabel("From month").first()).toHaveValue("");
    await education.getByLabel("To year").first().selectOption("2011");
    await education.getByRole("button", { name: "Save", exact: true }).click();
    await expect(education.getByRole("alert")).toHaveText("The end year is before the start year.");
    await education.getByLabel("To year").first().selectOption("2014");
    await education.getByRole("button", { name: "Save", exact: true }).click();
    await expect(education.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
    await expect(education.getByText("2012 to 2014")).toBeVisible();
    await expect(education.getByText("2006 to 2010")).toBeVisible();
  });

  await test.step("discard the draft", async () => {
    await page.getByRole("button", { name: "Discard this draft" }).click();
    await expect(page.getByRole("button", { name: "Discard draft" })).toBeFocused();
    await page.getByRole("button", { name: "Keep it" }).click();
    await expect(page.getByRole("button", { name: "Discard this draft" })).toBeFocused();
    await page.getByRole("button", { name: "Discard this draft" }).click();
    await page.getByRole("button", { name: "Discard draft" }).click();
    await expect(page.getByText("Draft discarded.")).toBeVisible();
    await expect(page.getByLabel(/CV file/)).toBeAttached();
  });
});
