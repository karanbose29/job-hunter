import { expect, test } from "@playwright/test";
import { env } from "./helpers";

// Local Supabase has Google and LinkedIn switched on with placeholder ids (supabase/config.jsonc),
// so this checks our half of the flow: the buttons appear, and Supabase's sign-in step sends the
// browser to the provider with the right return addresses. We read that redirect ourselves and
// stop there, so no request ever reaches Google or LinkedIn.
const AUTH = `${env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1`;
const APP = `http://127.0.0.1:${process.env.E2E_PORT ?? "3000"}`;
const cases = [
  { label: "Continue with Google", host: "accounts.google.com", provider: "google" },
  { label: "Continue with LinkedIn", host: "linkedin.com", provider: "linkedin_oidc" },
];

for (const c of cases) {
  test(`${c.label} sends the browser to ${c.host}`, async ({ page }) => {
    let location = "";
    await page.route(`${AUTH}/authorize**`, async (route) => {
      const res = await route.fetch({ maxRedirects: 0 });
      location = res.headers()["location"] ?? "";
      await route.fulfill({ status: 200, contentType: "text/html", body: "<p>stopped before the provider</p>" });
    });
    await page.goto("/login");
    await page.getByRole("button", { name: c.label }).click();
    await expect(page.getByText("stopped before the provider")).toBeVisible();

    const url = new URL(location);
    expect(url.hostname.endsWith(c.host)).toBe(true);
    expect(url.searchParams.get("client_id")).toContain("local-placeholder");
    expect(url.searchParams.get("redirect_uri")).toBe(`${AUTH}/callback`);
    // Supabase keeps our return address in its signed state; LinkedIn's URL also shows it as redirect_to.
    const back = url.searchParams.get("redirect_to");
    if (back) expect(back).toBe(`${APP}/auth/confirm?via=${c.provider}`);
  });
}

test("a cancelled provider sign-in explains what happened", async ({ page }) => {
  await page.goto("/auth/confirm?via=google&error=access_denied");
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByText("Sign-in with Google was cancelled or did not finish")).toBeVisible();
});
