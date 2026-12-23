import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { env, newUser, signIn } from "./helpers";

// Runs with Job Hunter's own AI on (made-up key, nothing reaches a provider): see .github/workflows/ci.yml.
test.skip(process.env.HOSTED_AI_ENABLED !== "1", "Needs HOSTED_AI_ENABLED=1 and HOSTED_GEMINI_API_KEY=made-up.");

const opts = { auth: { persistSession: false } };
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_TEST_SECRET_KEY, opts);
const idOf = async (u: { email: string; password: string }) =>
  (await createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, opts).auth.signInWithPassword(u)).data.user!.id;

for (const size of [{ name: "desktop", width: 1280, height: 900 }, { name: "phone", width: 390, height: 844 }]) {
  test(`Insiders: join with a separate consent box, then leave (${size.name})`, async ({ page }) => {
    await page.setViewportSize(size);
    const u = await newUser();
    const userId = await idOf(u);
    await signIn(page, u);
    await page.goto("/account#insiders");

    const box = page.getByRole("region", { name: /Job Hunter Insiders/ });
    await expect(box).toContainText("10 extra runs");
    const consent = box.getByRole("checkbox", { name: /may contact me by email, phone or WhatsApp/ });
    await expect(consent).not.toBeChecked();
    await expect(box.getByLabel("Email for feedback")).toHaveValue(u.email);

    // The browser asks for the box first; without it, nothing is saved.
    await box.getByLabel("WhatsApp number").fill("98765 43210");
    await box.getByRole("button", { name: "Join Insiders" }).click();
    expect((await admin.from("insiders").select("user_id").eq("user_id", userId)).data).toEqual([]);

    await consent.check();
    await box.getByRole("button", { name: "Join Insiders" }).click();
    await expect(page.locator("p[role=status].notice")).toContainText("Welcome to Job Hunter Insiders");
    await expect(box).toContainText("+91 98765 43210");
    await expect(box).toContainText("arrive when this month's free runs are used up");
    expect((await admin.from("insiders").select("whatsapp").eq("user_id", userId).single()).data).toEqual({ whatsapp: "+919876543210" });

    // No sideways scrolling on a phone.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    await box.getByRole("button", { name: "Leave Insiders" }).click();
    await expect(page.locator("p[role=status].notice")).toContainText("Your WhatsApp number and contact email were deleted");
    expect((await admin.from("insiders").select("user_id").eq("user_id", userId)).data).toEqual([]);
    await expect(box.getByRole("checkbox")).not.toBeChecked();
  });
}

test("Invite friends: a friend signs up from the link and both get 5 runs once the friend approves a profile", async ({ page, browser }) => {
  const u = await newUser();
  const userId = await idOf(u);
  await admin.from("profile_versions").insert({ user_id: userId, version: 1, status: "approved", approved_at: new Date().toISOString(), preferences: {},
    data: { full_name: "Asha Example", email: u.email, phone: "", headline: "PM", location: "Pune", skills: [], facts: [] } });
  await signIn(page, u);
  await page.goto("/account#invite");
  const card = page.getByRole("region", { name: "Invite friends" });
  await expect(card).toContainText("0 of 5 friends counted");
  const link = await card.getByLabel("Your invite link").inputValue();
  expect(link).toMatch(/\/r\/[a-z0-9]{8}$/);
  await expect(card.getByRole("link", { name: /Share on WhatsApp/ })).toHaveAttribute("href", new RegExp(`^https://wa\\.me/\\?text=.*${encodeURIComponent(link).replace(/[.]/g, "\\.")}`));

  // The friend, in a browser of their own, signs up with email from the link.
  const friend = await browser.newContext();
  const fp = await friend.newPage();
  await fp.goto(new URL(link).pathname);
  await expect(fp).toHaveURL(/\/login\?from=friend/);
  await expect(fp.getByText("A friend invited you")).toBeVisible();
  const email = `e2e-friend-${randomUUID()}@example.test`;
  await fp.getByLabel("Email").fill(email);
  await fp.getByLabel("Password").fill(randomUUID());
  await fp.getByRole("button", { name: "Create account" }).click();
  await expect.poll(async () => (await admin.from("referrals").select("status, referrer_id").eq("referrer_id", userId)).data).toEqual([{ status: "waiting", referrer_id: userId }]);
  await friend.close();

  await page.reload();
  await expect(card).toContainText("1 friend has signed up and not approved a profile yet");

  // The friend approves a profile of their own: a different person, so both are paid.
  const friendId = (await admin.from("referrals").select("user_id").eq("referrer_id", userId).single()).data!.user_id as string;
  await admin.from("profile_versions").insert({ user_id: friendId, version: 1, status: "draft", preferences: {},
    data: { full_name: "Ravi Other", email, phone: "", headline: "Analyst", location: "Delhi", skills: [], facts: [] } });
  // Turning the draft into an approved profile fires the same database trigger as approving it on the Profile page.
  await admin.from("profile_versions").update({ status: "approved", approved_at: new Date().toISOString() }).eq("user_id", friendId).eq("status", "draft");

  await page.reload();
  await expect(card).toContainText("1 of 5 friends counted");
  await expect(card).toContainText("5 extra runs earned");
  await page.goto("/dashboard");
  await expect(page.getByRole("region", { name: "AI runs" })).toContainText("plus 5 runs extra, kept until used");
});
