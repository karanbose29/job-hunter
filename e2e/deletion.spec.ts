import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { env, newUser, signIn } from "./helpers";

test("an interrupted deletion locks the account, is shown everywhere, and can be finished", async ({ page }) => {
  const u = await newUser();
  await signIn(page, u);
  // Simulate a deletion that started and then stopped (for example the server restarted).
  const client = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  expect((await client.auth.signInWithPassword(u)).error).toBeNull();
  expect((await client.rpc("begin_account_deletion")).error).toBeNull();

  await page.goto("/jobs/new");
  await expect(page.getByRole("status")).toContainText("Your account deletion has not finished");
  await page.getByLabel("Job title *").fill("Analyst");
  await page.getByLabel("Company *").fill("Acme");
  await page.getByRole("button", { name: "Save to board" }).click();
  await expect(page.getByText(/Your account is being deleted, so changes are no longer saved/)).toBeVisible();

  await page.getByRole("link", { name: "Finish deleting it" }).click();
  await expect(page.getByRole("heading", { name: "Account deletion in progress" })).toBeVisible();
  await expect(page.getByLabel("Type DELETE to confirm")).toHaveCount(0);
  await page.getByRole("button", { name: "Finish deleting my account" }).click();
  await expect(page.getByText("Your account and data were deleted.")).toBeVisible();
  await page.goto("/track");
  await expect(page).toHaveURL(/\/login/);
});

test("deleting from the Account page asks for DELETE and signs out", async ({ page }) => {
  const u = await newUser();
  await signIn(page, u);
  await page.goto("/account");
  // Delete starts closed at the bottom of Your data; a failed try keeps it open.
  await page.getByText("Delete your account").click();
  await page.getByRole("button", { name: "Delete my account" }).click();
  await expect(page.getByText("Type DELETE to confirm.")).toBeVisible();
  await page.getByLabel("Type DELETE to confirm").fill("delete");
  await page.getByRole("button", { name: "Delete my account" }).click();
  await expect(page.getByText("Your account and data were deleted.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
});
