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

  // Warm paths open first: one card for Priya, with the request drafted inside it.
  await page.goto("/contacts");
  await expect(page.getByRole("link", { name: "Warm paths", exact: true })).toHaveAttribute("aria-current", "page");
  const counts = page.getByRole("group", { name: "Your referrals" });
  await expect(counts).toContainText("1 company where you know someone");
  await expect(counts).toContainText("0 asks waiting for a reply");
  const warm = page.getByRole("list", { name: "People you know at companies you're looking at" });
  await expect(warm.getByRole("listitem")).toHaveCount(1);
  const card = warm.getByRole("listitem").filter({ hasText: "Priya Nair" });
  await expect(card).toContainText("Product Manager, saved");
  await card.getByRole("button", { name: "Draft ask to Priya Nair" }).click();
  await expect(page.getByLabel("Role")).toBeFocused();
  await expect(page.getByLabel("Message", { exact: true })).toHaveValue(/Hi Priya,[\s\S]*Product Manager role at Kite Labs Pvt Ltd \(job ID 4012345\)/);
  await expect(page.getByText(/Fill in before sending/)).toBeVisible();
  await card.getByRole("button", { name: "Close" }).click();
  await expect(card.getByRole("button", { name: "Draft ask to Priya Nair" })).toBeFocused();
  await card.getByRole("button", { name: "Draft ask to Priya Nair" }).click();
  await card.getByRole("button", { name: "I've sent it to Priya Nair" }).click();
  await expect(page.getByText("Marked as asked.")).toBeVisible();
  await expect(card).toContainText(/Asked \d+ \w+/);
  await expect(card.getByRole("button", { name: "Follow up with Priya Nair" })).toBeVisible();
  await expect(counts).toContainText("1 ask waiting for a reply");

  // The network map shows the same: the dot in the picture and the row in the list open the same person.
  await page.getByRole("link", { name: "Network map" }).click();
  await expect(page.getByRole("img", { name: /Graph of 1 company/ })).toBeVisible();
  await page.getByLabel("Include companies where I know no one").check();
  await expect(page.getByRole("img", { name: /Graph of 2 companies/ })).toBeVisible();
  await page.locator(".graph-contact").click();
  await expect(page.getByRole("heading", { name: "Priya Nair" })).toBeVisible();
  await page.getByRole("button", { name: "Draft warm referral ask" }).click();
  await expect(page.getByLabel("Message", { exact: true })).toHaveValue(/Hi Priya,/);
  await page.getByRole("button", { name: "I've sent it to Priya Nair" }).click();
  await expect(page.getByText("Marked as asked.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Kite Labs Pvt Ltd" })).toBeVisible();

  // The same person is named beside the job on Hunt and on its own page, and the badge opens the company here.
  await page.goto("/hunt");
  await expect(page.getByRole("link", { name: /Warm intro/ })).toHaveCount(1); // Kite Labs, not Nowhere Inc
  await page.getByRole("link", { name: "Warm intro: Priya Nair" }).click();
  await expect(page.getByRole("heading", { name: "Kite Labs Pvt Ltd" })).toBeVisible();
  await page.getByRole("link", { name: "Product Manager" }).click();
  await page.getByRole("link", { name: "Warm intro: Priya Nair" }).click();
  await expect(page.getByRole("heading", { name: "Kite Labs Pvt Ltd" })).toBeVisible();

  // A phone export: the company comes from the work address, and people with none are left out.
  await page.goto("/contacts?view=table");
  await page.getByText("Add", { exact: true }).click();
  await page.getByRole("link", { name: "Import contacts" }).click();
  await page.getByLabel("Contacts file").setInputFiles({ name: "contacts.vcf", mimeType: "text/vcard", buffer: Buffer.from("BEGIN:VCARD\nVERSION:3.0\nFN:Asha Rao\nEMAIL:asha@nowhere.com\nEND:VCARD\nBEGIN:VCARD\nVERSION:3.0\nFN:Mum\nEMAIL:mum@gmail.com\nEND:VCARD\n") });
  // Asha's work address puts her at Nowhere Inc, a company being looked at, so only she comes in.
  await expect(page.getByText("1 person works at companies you are looking at.")).toBeVisible();
  await page.getByRole("button", { name: "Import 1 person" }).click();
  await expect(page.getByText("1 person added.")).toBeVisible();
  await expect(warm.getByRole("listitem").filter({ hasText: "Asha Rao" })).toContainText("Nowhere Inc");
});

test("Choose a file opens the file picker, a file can be dropped, and a folder or empty file is explained", async ({ page }) => {
  await signIn(page, await newUser());
  await page.goto("/contacts");
  const card = page.getByRole("region", { name: "Import contacts" });

  // Clicking the visible button opens the picker, also with scripts turned off (it is a label for the file input).
  const chooser = page.waitForEvent("filechooser");
  await card.getByText("Choose a file", { exact: true }).click();
  await (await chooser).setFiles({ name: "LinkedIn_Connections.csv", mimeType: "text/csv", buffer: Buffer.from(`${NOTES}First Name,Last Name,URL,Email Address,Company,Position,Connected On\nPriya,Nair,https://www.linkedin.com/in/priya-nair,,Kite Labs,PM,12 Nov 2024\n`) });
  await expect(card.getByText(/LinkedIn: 1 person/)).toBeVisible();
  await expect(card.getByText("None of them work at companies you are looking at yet.")).toBeVisible();

  // An empty file, as a folder named like a zip arrives.
  await page.getByLabel("Contacts file").setInputFiles({ name: "Basic_LinkedInDataExport.zip", mimeType: "application/zip", buffer: Buffer.from("") });
  await expect(card.getByRole("alert")).toContainText("is empty, or it is a folder");

  // Dropping a file on the box reads it too.
  const data = await page.evaluateHandle(() => {
    const dt = new DataTransfer();
    dt.items.add(new File(["BEGIN:VCARD\nVERSION:3.0\nFN:Asha Rao\nORG:Kite Labs\nEND:VCARD\n"], "contacts.vcf", { type: "text/vcard" }));
    return dt;
  });
  await card.dispatchEvent("dragover", { dataTransfer: data });
  await card.dispatchEvent("drop", { dataTransfer: data });
  await expect(card.getByText(/Phone or vCard: 1 person/)).toBeVisible();
  await expect(card.getByRole("alert")).toHaveCount(0);
});

test("the file kept on this device offers people at companies the candidate looks at later", async ({ page }) => {
  const u = await newUser();
  const client = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  expect((await client.auth.signInWithPassword(u)).error).toBeNull();
  const add = async (company: string) => expect((await client.rpc("add_job", { p_title: "Product Manager", p_company: company, p_location: null, p_source_url: null, p_compensation: null, p_description: "", p_request_id: crypto.randomUUID() })).error).toBeNull();
  await add("Kite Labs Pvt Ltd");

  await signIn(page, u);
  await page.goto("/contacts");
  await page.getByLabel("Contacts file").setInputFiles({ name: "LinkedIn_Connections.csv", mimeType: "text/csv", buffer: Buffer.from(`${NOTES}First Name,Last Name,URL,Email Address,Company,Position,Connected On\nPriya,Nair,https://www.linkedin.com/in/priya-nair,,Kite Labs,PM,12 Nov 2024\nRahul,Mehta,https://www.linkedin.com/in/rahulm,,Nowhere Co,Engineer,01 Jan 2023\nAsha,Rao,https://www.linkedin.com/in/asha-rao,,,,01 Jan 2023\n`) });
  // People with a company are chosen at first.
  // Only people at companies the candidate looks at come in; there is nothing to choose. The rest stay in the kept file.
  await expect(page.getByRole("radio")).toHaveCount(0);
  await expect(page.getByText("1 person works at companies you are looking at.")).toBeVisible();
  await expect(page.getByLabel(/Remember my other contacts on this device/)).toBeChecked();
  await page.getByRole("button", { name: "Import 1 person" }).click();
  await expect(page.getByText("1 person added.")).toBeVisible();
  await expect(page.getByRole("heading", { name: /you know at companies you are looking at/ })).toHaveCount(0);

  // A new company to look at: Rahul, kept in the file on this device, is offered.
  await add("Nowhere Co");
  await page.goto("/contacts");
  const offer = page.getByRole("region", { name: "1 person you know at companies you are looking at" });
  await expect(offer).toContainText("at Nowhere Co");
  await offer.getByRole("button", { name: "Not now" }).click();
  await expect(offer).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("Referrals", { exact: true }).first()).toBeVisible();
  await expect(offer).toHaveCount(0); // not again until the companies change

  await add("Another Co");
  await page.goto("/contacts");
  await offer.getByRole("button", { name: "Import 1 person" }).click();
  await expect(page.getByText("1 person added from the file kept on this device.")).toBeVisible();
  await page.goto("/contacts?view=table");
  await expect(page.getByRole("link", { name: "Rahul Mehta" })).toBeVisible();

  // The import box says what is kept, and forgets it.
  await page.goto("/contacts?import=1");
  await expect(page.getByRole("status").filter({ hasText: "Kept on this device: your LinkedIn file, 2 people with a company" })).toBeVisible();
  await page.getByRole("button", { name: "Forget it" }).click();
  await expect(page.getByText("Kept on this device")).toHaveCount(0);
  await page.reload();
  await expect(page.getByLabel("Contacts file")).toBeAttached();
  await expect(page.getByText("Kept on this device")).toHaveCount(0);
});

test("the import warns before the 2,000 limit and imports only what fits", async ({ page }) => {
  const u = await newUser();
  const client = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  const { data } = await client.auth.signInWithPassword(u);
  for (const company of ["Kite Labs", "Nowhere Co"]) expect((await client.rpc("add_job", { p_title: "PM", p_company: company, p_location: null, p_source_url: null, p_compensation: null, p_description: "", p_request_id: crypto.randomUUID() })).error).toBeNull();
  expect((await client.from("contacts").insert(Array.from({ length: 1999 }, (_, i) => ({ user_id: data.user!.id, name: `Person ${i}`, company: "Somewhere" })))).error).toBeNull();
  await signIn(page, u);
  await page.goto("/contacts?import=1");
  await page.getByLabel("Contacts file").setInputFiles({ name: "contacts.vcf", mimeType: "text/vcard", buffer: Buffer.from("BEGIN:VCARD\nVERSION:3.0\nFN:Asha Rao\nORG:Kite Labs\nEND:VCARD\nBEGIN:VCARD\nVERSION:3.0\nFN:Ravi Iyer\nORG:Nowhere Co\nEND:VCARD\n") });
  await expect(page.getByText("You can keep 2,000 contacts, so 1 person will be imported")).toBeVisible();
  await page.getByRole("button", { name: "Import 1 of 2 people" }).click();
  await expect(page.getByText("1 person added.")).toBeVisible();
});

test("a file with nobody at the companies being looked at is kept for later", async ({ page }) => {
  await signIn(page, await newUser());
  await page.goto("/contacts");
  await page.getByLabel("Contacts file").setInputFiles({ name: "LinkedIn_Connections.csv", mimeType: "text/csv", buffer: Buffer.from(`${NOTES}First Name,Last Name,URL,Email Address,Company,Position,Connected On\nPriya,Nair,https://www.linkedin.com/in/priya-nair,,Kite Labs,PM,12 Nov 2024\n`) });
  await expect(page.getByText("None of them work at companies you are looking at yet.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Import/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Keep for later" }).click();
  await expect(page.getByText(/Kept on this device. When you save a job/)).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Kept on this device: your LinkedIn file, 1 person with a company" })).toBeVisible();
});
