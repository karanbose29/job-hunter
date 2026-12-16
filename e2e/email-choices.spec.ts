import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { env, newUser, signIn } from "./helpers";

test("update and offer emails: chosen in Settings, and stopped from the email link while signed out", async ({ page, browser }) => {
  const u = await newUser();
  await signIn(page, u);
  await page.goto("/account");
  const updates = page.getByRole("checkbox", { name: /Updates/ });
  const offers = page.getByRole("checkbox", { name: /Offers from our partners/ });
  await expect(updates).toBeChecked();
  await expect(offers).toBeChecked();
  await offers.uncheck();
  await page.getByRole("button", { name: "Save email choices" }).click();
  await expect(page.getByText("Email choices saved.")).toBeVisible();
  await expect(offers).not.toBeChecked();
  await expect(updates).toBeChecked();

  const client = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  expect((await client.auth.signInWithPassword(u)).error).toBeNull();
  const token = (await client.from("email_choices").select("unsubscribe_token").single()).data!.unsubscribe_token as string;

  // Opening the link alone changes nothing; the button does.
  const out = await browser.newPage();
  await out.goto(`/unsubscribe/updates?t=${token}`);
  await expect(out.getByRole("heading", { name: "Stop update and offer emails" })).toBeVisible();
  expect((await client.from("email_choices").select("updates").single()).data!.updates).toBe(true);
  await out.getByRole("button", { name: "Stop these emails" }).click();
  await expect(out.getByRole("status")).toContainText("You won't get updates or partner offers");
  await out.goto("/unsubscribe/updates?t=00000000-0000-4000-8000-000000000000");
  await out.getByRole("button", { name: "Stop these emails" }).click();
  await expect(out.getByRole("alert").filter({ hasText: "That link didn't work" })).toBeVisible();

  await page.reload();
  await expect(updates).not.toBeChecked();
  await expect(offers).not.toBeChecked();

  // The one-click address email apps call answers without a session.
  const res = await out.request.post(`/unsubscribe/updates/one-click?t=${token}`);
  expect(res.status()).toBe(200);
});
