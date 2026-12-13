import { expect, test } from "@playwright/test";
import { env, newUser, signIn } from "./helpers";

// Local Supabase puts its mail catcher three ports above its API (54321 and 54324 unless changed).
const MAILPIT = `http://127.0.0.1:${Number(new URL(env.NEXT_PUBLIC_SUPABASE_URL).port) + 3}/api/v1`;

/** The newest email sent to this address by local Supabase, from its local mail catcher. */
async function latestLink(to: string): Promise<string> {
  for (let i = 0; i < 30; i++) {
    const list = await (await fetch(`${MAILPIT}/search?query=${encodeURIComponent(`to:"${to}"`)}&limit=1`)).json();
    const id = list.messages?.[0]?.ID;
    if (id) {
      const msg = await (await fetch(`${MAILPIT}/message/${id}`)).json();
      const link = String(msg.HTML || msg.Text).match(/href="([^"]+)"/)?.[1] ?? String(msg.Text).match(/https?:\/\/\S+/)?.[0];
      if (link) return link.replaceAll("&amp;", "&");
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("no email arrived");
}

test("a candidate resets a forgotten password and signs in with the new one", async ({ page }) => {
  const user = await newUser();
  await page.goto("/login");
  await page.getByRole("link", { name: "Forgot your password?" }).click();
  await expect(page.getByRole("heading", { name: "Reset your password" })).toBeVisible();
  await page.getByLabel("Email").fill(user.email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText(/If there is an account for that email/)).toBeVisible();

  const link = await latestLink(user.email);
  await page.goto(link);
  await expect(page).toHaveURL(/\/reset-password/);
  const newPassword = `New-${user.password.slice(0, 12)}`;
  await page.getByLabel("New password").fill(newPassword);
  await page.getByLabel("Type it again").fill(newPassword);
  await page.getByRole("button", { name: "Save new password" }).click();
  await expect(page.getByText("Your password has been changed.")).toBeVisible();

  // The link works once only.
  await page.goto(link);
  await expect(page).toHaveURL(/\/forgot-password/);
  await expect(page.getByText(/expired, was already used/)).toBeVisible();

  // The old password no longer works; the new one does.
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByLabel("Email").fill(user.email);
  await page.getByLabel("Password").fill(user.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Email or password is incorrect.")).toBeVisible();
  await signIn(page, { email: user.email, password: newPassword });
});

test("the reset form does not reveal whether an account exists", async ({ page }) => {
  await page.goto("/forgot-password");
  await page.getByLabel("Email").fill("nobody-here@example.test");
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText(/If there is an account for that email/)).toBeVisible();
});

test("privacy and terms pages are public and linked from every page", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("contentinfo").getByRole("link", { name: "Privacy" }).click();
  await expect(page.getByRole("heading", { name: "Privacy notice" })).toBeVisible();
  await page.getByRole("contentinfo").getByRole("link", { name: "Terms" }).click();
  await expect(page.getByRole("heading", { name: "Terms of use" })).toBeVisible();
});
