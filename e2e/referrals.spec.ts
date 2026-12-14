import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { env, newUser, signIn } from "./helpers";

const NOTES = 'Notes:\n"When exporting your connection data, you may notice that some of the email addresses are missing."\n\n';

test("a candidate imports LinkedIn connections and drafts a referral request", async ({ page }) => {
  const u = await newUser();
  const client = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  expect((await client.auth.signInWithPassword(u)).error).toBeNull();
  const add = async (title: string, company: string, url: string | null) => expect((await client.rpc("add_job", { p_title: title, p_company: company, p_location: null, p_source_url: url, p_compensation: null, p_description: "", p_request_id: crypto.randomUUID() })).error).toBeNull();
  await add("Product Manager", "Kite Labs Pvt Ltd", "https://boards.greenhouse.io/kitelabs/jobs/4012345");
  await add("Operations Lead", "Nowhere Inc", null);

  await signIn(page, u);
  await page.goto("/contacts");
  // Nothing there yet: the import is the first thing offered. This is the newer export, without companies.
  await page.getByLabel("Contacts file").setInputFiles({ name: "Connections.csv", mimeType: "text/csv", buffer: Buffer.from(`${NOTES}First Name,Last Name,URL,Connected On\nPriya,Nair,https://www.linkedin.com/in/priya-nair,12 Nov 2024\nRahul,Mehta,https://www.linkedin.com/in/rahulm,01 Jan 2023\n`) });
  await expect(page.getByText("LinkedIn left companies out of this file.")).toBeVisible();
  await page.getByRole("button", { name: "Import 2 people" }).click();
  await expect(page.getByText("2 people added.")).toBeVisible();

  // Companies are set by hand, for several at once.
  await page.getByLabel("Tick Priya Nair").check();
  await page.getByLabel("Company", { exact: true }).fill("Kite Labs");
  await page.getByLabel("How well you know them").selectOption("3");
  await page.getByRole("button", { name: "Set for ticked" }).click();
  await expect(page.getByText("1 contact updated.")).toBeVisible();

  await page.goto("/contacts");
  await expect(page.getByRole("link", { name: "Referral network", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("img", { name: /Graph of 1 company/ })).toBeVisible();
  await page.getByLabel("Include companies where I know no one").check();
  await expect(page.getByRole("img", { name: /Graph of 2 companies/ })).toBeVisible();
  // The dot in the picture and the row in the list open the same person.
  await page.locator(".graph-contact").click();
  await expect(page.getByRole("heading", { name: "Priya Nair" })).toBeVisible();
  await page.getByRole("button", { name: "Draft warm referral ask" }).click();
  await expect(page.getByLabel("Message", { exact: true })).toHaveValue(/Hi Priya,[\s\S]*Product Manager role at Kite Labs Pvt Ltd \(job ID 4012345\)/);
  await expect(page.getByText(/Fill in before sending/)).toBeVisible();

  await page.getByRole("button", { name: "Add Priya Nair to this job as a referrer" }).click();
  await expect(page.getByText("Added to this job.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Kite Labs Pvt Ltd" })).toBeVisible();

  // The same person is named beside the job on Hunt and on its own page, and the badge opens the company here.
  await page.goto("/hunt");
  await expect(page.getByRole("link", { name: /Warm intro/ })).toHaveCount(1); // Kite Labs, not Nowhere Inc
  await page.getByRole("link", { name: "Warm intro: Priya Nair" }).click();
  await expect(page.getByRole("heading", { name: "Kite Labs Pvt Ltd" })).toBeVisible();
  await page.getByRole("link", { name: "Product Manager" }).click();
  await page.getByRole("link", { name: "Warm intro: Priya Nair" }).click();
  await expect(page.getByRole("heading", { name: "Kite Labs Pvt Ltd" })).toBeVisible();

  // The list points to the network too.
  await page.goto("/contacts?view=table");
  await page.getByRole("link", { name: "Open your referral network" }).click();
  await expect(page.getByRole("img", { name: /Graph of 1 company/ })).toBeVisible();

  // A phone export: the company comes from the work address, and people with none are left out.
  await page.getByRole("link", { name: "Import contacts" }).click();
  await page.getByLabel("Contacts file").setInputFiles({ name: "contacts.vcf", mimeType: "text/vcard", buffer: Buffer.from("BEGIN:VCARD\nVERSION:3.0\nFN:Asha Rao\nEMAIL:asha@nowhere.com\nEND:VCARD\nBEGIN:VCARD\nVERSION:3.0\nFN:Mum\nEMAIL:mum@gmail.com\nEND:VCARD\n") });
  await expect(page.getByLabel("Only people with a company")).toBeChecked();
  await page.getByRole("button", { name: "Import 1 person" }).click();
  await expect(page.getByText("1 person added.")).toBeVisible();
  await expect(page.getByRole("button", { name: /Nowhere Inc/ })).toBeVisible();
});
