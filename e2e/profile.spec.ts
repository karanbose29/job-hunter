import { expect, test } from "@playwright/test";
import { newUser, signIn } from "./helpers";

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
    await expect(experience.getByText("Lumen Payments, Bengaluru")).toBeVisible();
    await expect(experience.getByText("Jan 2021 to now")).toBeVisible();
  });

  await test.step("remove a line, undo, remove again, add a line", async () => {
    await page.getByRole("button", { name: "Edit experience" }).click();
    await experience.getByRole("button", { name: /Remove: Built SQL dashboards/ }).click();
    await experience.getByRole("button", { name: "Undo" }).click();
    await expect(experience.getByRole("button", { name: /Remove: Built SQL dashboards/ })).toBeVisible();
    await experience.getByRole("button", { name: /Remove: Built SQL dashboards/ }).click();
    await experience.getByRole("button", { name: "Add a line" }).last().click();
    await page.keyboard.type("Wrote the weekly category report");
    await experience.getByRole("button", { name: "Done" }).click();
    await expect(page.getByRole("button", { name: "Edit experience" })).toBeFocused();
    await expect(experience.getByText("Built SQL dashboards")).toHaveCount(0);
    await expect(page.getByText("Unsaved changes")).toBeVisible();
  });

  await test.step("edit preferences and save the draft", async () => {
    const roles = page.getByLabel("Roles", { exact: true });
    await roles.fill("Senior Product Manager");
    await roles.press("Enter"); // must not approve
    await expect(page.getByText("Unsaved changes")).toBeVisible();
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page.getByText("Draft saved.")).toBeVisible();
    await expect(experience.getByText("Wrote the weekly category report")).toBeVisible();
    await expect(experience.getByText("Built SQL dashboards")).toHaveCount(0);
    await expect(page.getByLabel("Roles", { exact: true })).toHaveValue("Senior Product Manager");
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
    await looking.getByRole("button", { name: /^Roles/ }).click();
    await expect(looking.getByLabel("Roles")).toBeFocused();
    await looking.getByLabel("Roles").fill("Something else");
    await page.keyboard.press("Escape");
    const roles = looking.getByRole("button", { name: /^Roles.*Senior Product Manager/ });
    await expect(roles).toBeFocused();
    await roles.click();
    await looking.getByLabel("Roles").fill("General Manager, Operations Director");
    await page.keyboard.press("Enter");
    await expect(looking.getByText("Roles saved.")).toBeVisible();
    await looking.getByRole("button", { name: /^Work arrangement/ }).click();
    await looking.getByLabel("Work arrangement").selectOption("hybrid");
    await looking.getByRole("button", { name: "Save" }).click();
    await expect(looking.getByText("Work arrangement saved.")).toBeVisible();
    await page.reload();
    await expect(page.getByText(/Approved version 3/)).toBeVisible();
    await expect(looking.getByRole("button", { name: /General Manager, Operations Director/ })).toBeVisible();
    await expect(looking.getByRole("button", { name: /Hybrid/ })).toBeVisible();
    await expect(page.getByRole("region", { name: "Experience" }).getByText("Wrote the weekly category report")).toBeVisible();
  });

  await test.step("on the approved profile, change skills with built-in tags and typed ones", async () => {
    const skills = page.getByRole("region", { name: "Skills" });
    await skills.getByRole("button", { name: "Edit skills" }).click();
    const box = skills.getByLabel("Add a skill");
    await expect(box).toBeFocused();
    await box.fill("negot");
    await skills.getByRole("button", { name: "Add Negotiation", exact: true }).click();
    await box.fill("power bi, Contract farming");
    await box.press("Enter");
    const chosen = skills.getByRole("list", { name: "Your skills" });
    await expect(chosen.getByText("Power BI", { exact: true })).toBeVisible(); // the built-in spelling
    await skills.getByRole("button", { name: "Remove Contract farming" }).click();
    await box.fill("Budgeting"); // typed but not added: still saved
    await skills.getByRole("button", { name: "Save skills" }).click();
    await expect(skills.getByText("Skills saved.")).toBeVisible();
    await page.reload();
    await expect(page.getByText(/Approved version 4/)).toBeVisible();
    for (const s of ["Negotiation", "Power BI", "Budgeting"]) await expect(skills.getByText(s, { exact: true })).toBeVisible();
    await expect(skills.getByText("Contract farming")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /General Manager, Operations Director/ })).toBeVisible();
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
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});
