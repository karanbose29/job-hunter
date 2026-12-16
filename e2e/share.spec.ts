import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import { env, newUser, signIn } from "./helpers";

// What Android sends when a job is shared to the installed app: a GET to /share with the shared
// title, text and link. Synthetic wording; no real posting.
const shared = "/share?" + new URLSearchParams({ title: "", text: "Check out this job at Acme Pay: Senior Product Manager", url: "https://example.com/jobs/view/123" });

test("a job shared to Job Hunter is saved in one tap", async ({ page }) => {
  await signIn(page, await newUser());
  await page.goto(shared);
  await expect(page.getByRole("heading", { name: "Save this job", level: 1 })).toBeVisible();
  await expect(page.getByLabel("Job title *")).toHaveValue("Senior Product Manager");
  await expect(page.getByLabel("Company *")).toHaveValue("Acme Pay");
  await expect(page.getByLabel("Link")).toHaveValue("https://example.com/jobs/view/123");
  await page.getByRole("button", { name: "Save to board" }).click();
  await expect(page.getByRole("heading", { name: "Senior Product Manager", level: 1 })).toBeVisible();
  await expect(page.getByText("Acme Pay").first()).toBeVisible();
});

test("a page sent from a LinkedIn job is filled in from its tab title; an inbox is turned back", async ({ page }) => {
  await signIn(page, await newUser());
  await page.goto("/share?" + new URLSearchParams({ title: "Acme Pay hiring Senior Product Manager in Bengaluru, Karnataka, India | LinkedIn", text: "", url: "https://www.linkedin.com/jobs/view/4012345/" }));
  await expect(page.getByText("Filled in from what you shared. Check it, then save.")).toBeVisible();
  await expect(page.getByLabel("Job title *")).toHaveValue("Senior Product Manager");
  await expect(page.getByLabel("Company *")).toHaveValue("Acme Pay");
  await expect(page.getByLabel("Location")).toHaveValue("Bengaluru, Karnataka");

  await page.goto("/share?" + new URLSearchParams({ title: "", text: "", url: "https://www.naukri.com/mnjuser/inbox" }));
  await expect(page.getByRole("status")).toHaveText("This page does not look like a job on Naukri. Open the job itself, then send it again. Or fill in the job here.");
  await expect(page.getByLabel("Job title *")).toHaveValue("");
  await expect(page.getByLabel("Link")).toHaveValue("");
});

test("a job shared while signed out comes back after signing in", async ({ page }) => {
  const user = await newUser();
  await page.goto(shared);
  await expect(page).toHaveURL(/\/login\?next=/);
  await expect(page.getByText("Sign in to save the job you shared.")).toBeVisible();
  await page.getByLabel("Email").fill(user.email);
  await page.getByLabel("Password").fill(user.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/share\?/);
  await expect(page.getByLabel("Company *")).toHaveValue("Acme Pay");
});

test("the app can be installed and offers itself in the Share menu", async ({ request }) => {
  const res = await request.get("/manifest.webmanifest", { maxRedirects: 0 });
  expect(res.status()).toBe(200);
  const m = await res.json();
  expect(m).toMatchObject({ name: "Job Hunter", id: "/track", start_url: "/dashboard", display: "standalone", share_target: { action: "/share", method: "GET" } });
  for (const icon of m.icons) {
    const img = await request.get(icon.src, { maxRedirects: 0 });
    expect(img.status()).toBe(200);
    expect(img.headers()["content-type"]).toBe("image/png");
  }
});

test("the account menu explains how to share jobs from other apps", async ({ page }) => {
  await signIn(page, await newUser());
  // A new user is sent on to /profile; start from a settled page.
  await page.goto("/account");
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Your profile and account" }).click();
  await page.getByRole("menuitem", { name: "Save jobs" }).click();
  await expect(page.getByRole("heading", { name: "Save jobs from other apps", level: 1 })).toBeVisible();
  await expect(page.getByText("Add to Home screen")).toBeVisible();
});

test("a job sent without its description can have it pasted in, then the fit check runs", async ({ page }) => {
  const user = await newUser();
  const opts = { auth: { persistSession: false } };
  const { data } = await createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, opts).auth.signInWithPassword(user);
  expect((await createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_TEST_SECRET_KEY, opts).from("profile_versions").insert({
    user_id: data.user!.id, version: 1, status: "approved", approved_at: new Date().toISOString(), preferences: { locations: "Bengaluru" },
    data: { full_name: "Asha Rao", headline: "Category Head", years_experience: 12, skills: ["Merchandising"], facts: [
      { id: "F1", kind: "experience", text: "Category Head, Orbit Retail, Bengaluru, Jan 2019 - Present" },
      { id: "F2", kind: "achievement", text: "Grew home and kitchen merchandising revenue by 40% with new private labels" },
    ] },
  })).error).toBeNull();
  await signIn(page, user);

  await page.goto("/share?" + new URLSearchParams({ title: "VP Hardlines - Orbit Retail - 12 to 18 years - Bengaluru", text: "", url: "https://www.naukri.com/job-listings-vp-hardlines-orbit-retail-bengaluru-12-to-18-years-151225000001" }));
  await expect(page.getByLabel("Description")).toBeHidden();
  await page.getByText("Add the job description, for the fit check").click();
  await expect(page.getByLabel("Description")).toBeVisible();
  await page.getByRole("button", { name: "Save to board" }).click();

  await expect(page.getByTestId("no-description")).toContainText("saved without its description");
  await expect(page.getByLabel("Job description")).toBeHidden();
  await page.getByText("Paste the job description").click();
  await page.getByLabel("Job description").fill([
    "- 12+ years of experience in merchandising for home and kitchen categories",
    "- Experience building private labels and growing revenue",
    "- Strong knowledge of vendor negotiation and sourcing",
    "- Lead a team of category managers across hardlines",
  ].join("\n"));
  await page.getByRole("button", { name: "Save and check fit" }).click();
  await expect(page.getByText("Description saved and fit check updated.")).toBeVisible();
  await expect(page.getByTestId("fit-score")).toHaveText(/\d+% (Strong|Partial|Low) match/);
  await expect(page.getByTestId("no-description")).toHaveCount(0);
});

test("a bare link: named from a LinkedIn link that carries the job's words, otherwise the candidate is asked to type them", async ({ page }) => {
  const u = await newUser();
  await signIn(page, u);
  await page.goto("/share?" + new URLSearchParams({ text: "https://www.linkedin.com/jobs/view/head-of-product-at-acme-pay-4123456789/" }));
  await expect(page.getByLabel("Job title *")).toHaveValue("Head of Product");
  await expect(page.getByLabel("Company *")).toHaveValue("Acme Pay");
  await page.goto("/share?" + new URLSearchParams({ text: "https://www.linkedin.com/jobs/view/4123456789/" }));
  await expect(page.getByTestId("link-only")).toContainText("Your app sent only the link");
  await expect(page.getByLabel("Job title")).toBeFocused();
  // Saved in one tap, named later from the board.
  await page.getByRole("button", { name: "Save to board" }).click();
  await expect(page.getByRole("heading", { name: "LinkedIn job 4123456789", level: 1 })).toBeVisible();
  await expect(page.getByTestId("unnamed")).toContainText("Saved from a link only");
  await page.goto("/track");
  await page.getByRole("link", { name: /Add the title and company/ }).first().click();
  await expect(page.getByLabel("Job title *")).toHaveValue("");
  await page.getByLabel("Job title *").fill("Head of Product");
  await page.getByLabel("Company *").fill("Acme Pay");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("heading", { name: "Head of Product", level: 1 })).toBeVisible();
  await expect(page.getByTestId("unnamed")).toHaveCount(0);
});
