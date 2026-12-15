/** Referral graph: importing contacts and matching them to companies, against LOCAL Supabase only. */
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { addJob } from "@/lib/services/applications";
import { addPerson, contactOptions, getContact, listContacts, saveContact } from "@/lib/services/crm";
import { companyKey, contactCounts, contactsAt, countNew, importContacts, linkedinKey, referralPaths, removeImported, tagContacts, targetCompanies, type ImportRow } from "@/lib/services/referrals";

const E = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m![1], m![2]]));
if (!E.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1")) throw new Error("Integration tests only run against local Supabase.");
const admin = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });
const anon = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });

type U = { supabase: SupabaseClient; userId: string };
async function makeUser(): Promise<U> {
  const email = `test-${randomUUID()}@example.test`;
  const password = randomUUID();
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const supabase = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  const s = await supabase.auth.signInWithPassword({ email, password });
  if (s.error) throw s.error;
  return { supabase, userId: data.user.id };
}
const row = (r: Partial<ImportRow> & { name: string }): ImportRow => ({ company: "", title: "", email: "", profile_url: "", ...r });
const li = (slug: string) => `https://www.linkedin.com/in/${slug}`;

describe("referral graph", () => {
  it("spells companies and LinkedIn links the same in the database and the app", async () => {
    const u = await makeUser();
    const names = ["Razorpay Software Pvt. Ltd.", "JPMorgan Chase & Co.", "Dr. Reddy’s Laboratories", "Limited", "  AT&T  Inc ", "Coca-Cola (India) Private Limited", "Booking.com", "Nestlé S.A.", "a/b\\c [d] {e} “f”", "Byte + Co", "Ola_Cabs – BLR", "Yahoo!", "株式会社メルカリ"];
    const urls = ["https://in.LinkedIn.com/in/Priya-N/?x=1", li("a%C3%A9"), "https://linkedin.com/in/x#y", "https://example.com/in/x", "https://www.linkedin.com/company/acme"];
    for (const name of names) await saveContact(u, { name: "C", company: name });
    for (const profile_url of urls) await saveContact(u, { name: "L", profile_url });
    const rows = (await u.supabase.from("contacts").select("company, company_normalized, profile_url, linkedin_url")).data!;
    expect(rows).toHaveLength(names.length + urls.length);
    for (const r of rows) {
      expect(r.company_normalized).toBe(companyKey(r.company));
      expect(r.linkedin_url).toBe(linkedinKey(r.profile_url));
    }
  });

  it("imports people once, fills blanks, and takes the import back", async () => {
    const u = await makeUser();
    const mine = await saveContact(u, { name: "Priya Nair", title: "My words", profile_url: li("priya"), relationship_strength: 3 });
    const people = [row({ name: "Priya Nair", company: "Razorpay", title: "Director", profile_url: li("Priya") }), row({ name: "Asha Rao", company: "Swiggy", email: "asha@example.com" }), row({ name: "Ravi Kumar", profile_url: li("ravi") })];
    expect(await importContacts(u, "linkedin_csv", people)).toEqual({ added: 2, filled: 1, unchanged: 0, noRoom: 0 });
    expect((await getContact(u, mine))!.contact).toMatchObject({ company: "Razorpay", title: "My words", source: "manual", relationship_strength: 3 });
    expect(await importContacts(u, "linkedin_csv", people)).toEqual({ added: 0, filled: 0, unchanged: 3, noRoom: 0 });
    expect(await contactCounts(u)).toEqual({ total: 3, noCompany: 1, imported: { linkedin_csv: 2, google_contacts: 0, vcf: 0 } });

    const [ravi] = (await listContacts(u, "", undefined, undefined, true)).rows;
    expect(ravi).toMatchObject({ name: "Ravi Kumar", source: "linkedin_csv", relationship_strength: 2 });
    expect(await tagContacts(u, [ravi.id, "nonsense"], { company: "PhonePe", strength: "1" })).toBe(1);
    expect((await getContact(u, ravi.id))!.contact).toMatchObject({ company: "PhonePe", relationship_strength: 1, company_normalized: "phonepe" });
    await saveContact(u, { name: "Ravi Kumar", company: "PhonePe" }, ravi.id); // a form without the question keeps the answer
    expect((await getContact(u, ravi.id))!.contact.relationship_strength).toBe(1);
    await expect(tagContacts(u, [ravi.id], { company: " ", strength: "" })).rejects.toThrow(/Add a company/);

    const { job } = await addJob(u, { title: "PM", company: "PhonePe", description: "x" });
    await addPerson(u, job.id, "referrer", { contactId: ravi.id });
    expect(await removeImported(u, "linkedin_csv")).toBe(1); // Asha; Ravi is on a job, Priya was added by hand
    expect((await contactCounts(u)).total).toBe(2);
  });

  it("refuses bad input and stops at the limit", async () => {
    const u = await makeUser();
    await expect(importContacts(u, "manual", [row({ name: "X" })])).rejects.toThrow(/Choose a LinkedIn/);
    await expect(importContacts(u, "vcf", [row({ name: "X", profile_url: "javascript:alert(1)" })])).rejects.toThrow(/could not be read/);
    await expect(importContacts(u, "vcf", [])).rejects.toThrow(/could not be read/);
    expect((await admin.from("contacts").insert(Array.from({ length: 1999 }, (_, i) => ({ user_id: u.userId, name: `C${i}` })))).error).toBeNull();
    expect(await countNew(u, [row({ name: "Fits" }), row({ name: "Does not" }), row({ name: "C5" })])).toEqual({ new: 2, room: 1, newAt: [0, 1] });
    expect(await importContacts(u, "vcf", [row({ name: "Fits" }), row({ name: "Does not" })])).toMatchObject({ added: 1, noRoom: 1 });
    await expect(saveContact(u, { name: "One more" })).rejects.toThrow(/up to 2,000 contacts/);
    // The database holds a looser line itself, as a backstop.
    expect((await admin.from("contacts").insert(Array.from({ length: 3000 }, (_, i) => ({ user_id: u.userId, name: `D${i}` })))).error).toBeNull();
    expect((await u.supabase.rpc("import_contacts", { p_source: "vcf", p_new: [row({ name: "Over" })], p_fill: [] })).error?.message).toMatch(/contact limit reached/);
  });

  it("finds ways in for saved, Ready and Applied jobs, warmest first, and offers those people first on a job", async () => {
    const u = await makeUser();
    await addJob(u, { title: "PM", company: "Swiggy", description: "x" });
    await addJob(u, { title: "PM, Maps", company: "Google India Pvt Ltd", description: "x" });
    await importContacts(u, "linkedin_csv", [row({ name: "Aaron", company: "Elsewhere" }), row({ name: "Zed", company: "Google LLC" })]);
    const paths = await referralPaths(u, await targetCompanies(u, null));
    expect(paths.map((p) => [p.key, p.best, p.contacts.map((c) => c.name), p.roles[0].status])).toEqual([["google", 2, ["Zed"], "Saved"], ["swiggy", null, [], "Saved"]]);
    expect((await contactOptions(u, "Google")).map((c) => c.name)).toEqual(["Zed", "Aaron"]);
  });

  it("finds who the candidate knows at the companies on a page, however the name is spelled", async () => {
    const [u, other] = [await makeUser(), await makeUser()];
    await importContacts(u, "linkedin_csv", [row({ name: "Zed", company: "Google LLC" }), row({ name: "Asha", company: "Google India" }), row({ name: "Tom", company: "Googleplex" }), row({ name: "Nobody" })]);
    const known = await contactsAt(u, ["Google", "Google India Pvt Ltd", "Swiggy", ""]);
    expect([...known].map(([key, people]) => [key, people.map((p) => p.name)])).toEqual([["google", ["Asha", "Zed"]]]);
    expect((await contactsAt(other, ["Google"])).size).toBe(0);
    expect((await contactsAt(u, [])).size).toBe(0);
  });

  it("keeps every candidate's people to themselves", async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    await importContacts(a, "vcf", [row({ name: "Private", company: "Acme" })]);
    const id = (await listContacts(a)).rows[0].id;
    expect((await listContacts(b)).rows).toEqual([]);
    expect(await tagContacts(b, [id], { company: "Stolen", strength: "" })).toBe(0);
    expect((await b.supabase.rpc("import_contacts", { p_source: "vcf", p_new: [], p_fill: [{ id, title: "Stolen" }] })).data).toEqual({ added: 0, filled: 0 });
    expect((await b.supabase.from("contacts").insert({ user_id: a.userId, name: "Planted" })).error).toBeTruthy();
    expect(await removeImported(b, "vcf")).toBe(0);
    expect((await getContact(a, id))!.contact).toMatchObject({ name: "Private", company: "Acme", title: "" });
    expect((await anon.rpc("import_contacts", { p_source: "vcf", p_new: [], p_fill: [] })).error).toBeTruthy();
    expect((await anon.from("contacts").select("id")).error).toBeTruthy();
  });
});
