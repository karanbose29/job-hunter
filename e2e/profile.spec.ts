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
    await page.getByRole("button", { name: "Edit what you are looking for" }).click();
    await page.getByLabel("Roles you want").fill("Senior Product Manager");
    await page.getByRole("button", { name: "Done" }).click();
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page.getByText("Draft saved.")).toBeVisible();
    await expect(experience.getByText("Wrote the weekly category report")).toBeVisible();
    await expect(experience.getByText("Built SQL dashboards")).toHaveCount(0);
    await expect(page.getByRole("region", { name: "What you are looking for" }).getByText("Senior Product Manager")).toBeVisible();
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
    await expect(page.getByRole("region", { name: "Experience" }).getByText("Wrote the weekly category report")).toBeVisible();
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
