/**
 * Follow-up dates (migration 20270102100000), against LOCAL Supabase only: the 7-day rule, dates the
 * candidate chooses, the list of every date a card has had, and who can read or write it.
 */
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { addDays, todayInIndia } from "@/lib/dates";
import { exportAll } from "@/lib/services/account";
import { columnOf, listBoard, listFollowUpDates, markFollowedUp, moveStage, setFollowUpDate, type Application } from "@/lib/services/applications";

const E = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").map((l) => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map((m) => [m![1], m![2]]));
if (!E.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1")) throw new Error("Integration tests only run against local Supabase.");
const admin = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.SUPABASE_TEST_SECRET_KEY, { auth: { persistSession: false } });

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
async function addCard(u: U, title = "Chief of Staff") {
  const r = await u.supabase.rpc("add_job", { p_title: title, p_company: "Kite Labs", p_location: null, p_source_url: null, p_compensation: null, p_description: "", p_request_id: randomUUID() });
  if (r.error) throw r.error;
  return (r.data as { application: Application }).application.id;
}
const card = async (u: U, id: string) => (await u.supabase.from("applications").select("*").eq("id", id).single()).data as Application;
const dates = async (u: U, id: string) => (await listFollowUpDates(u, [id])).get(id) ?? [];
const today = () => todayInIndia();

describe("follow-up dates", () => {
  it("keeps the 7-day rule: a card is due 7 days after it was applied, and again after a follow-up", async () => {
    const u = await makeUser();
    const id = await addCard(u);
    expect(await dates(u, id)).toEqual([]);
    await moveStage(u, id, "applied");
    let app = await card(u, id);
    expect(app.follow_up_due_on).toBe(addDays(today(), 7));
    expect(app.follow_up_chosen_on).toBeNull();
    expect(columnOf(app)).toBe("applied");
    expect((await dates(u, id)).map((d) => [d.due_on, d.set_by, d.ended_how])).toEqual([[addDays(today(), 7), "auto", null]]);

    // Applied 9 days ago: it shows in Follow up by itself.
    await admin.from("applications").update({ stage_changed_at: new Date(Date.now() - 9 * 864e5).toISOString() }).eq("id", id);
    app = await card(u, id);
    expect(app.follow_up_due_on).toBe(addDays(todayInIndia(new Date(Date.now() - 9 * 864e5)), 7));
    expect(columnOf(app)).toBe("followup");
    const board = await listBoard(u);
    expect(board.columns.find((c) => c.column === "followup")!.cards.map((c) => c.id)).toEqual([id]);

    // Following up starts the 7 days again and closes the date as followed up.
    await markFollowedUp(u, id);
    app = await card(u, id);
    expect(app.follow_up_due_on).toBe(addDays(today(), 7));
    const list = await dates(u, id);
    expect(list[0]).toMatchObject({ due_on: addDays(today(), 7), set_by: "auto", ended_at: null });
    expect(list[1]).toMatchObject({ ended_how: "followed_up" });
  });

  it("moves a Saved card straight to Follow up on the date chosen, keeping one date, not the automatic one", async () => {
    const u = await makeUser();
    const id = await addCard(u);
    await setFollowUpDate(u, id, today());
    const app = await card(u, id);
    expect(app.stage).toBe("applied");
    expect(app.applied_provenance).toBe("manual_move");
    expect(app.follow_up_due_on).toBe(today());
    expect(columnOf(app)).toBe("followup");
    expect((await dates(u, id)).map((d) => [d.due_on, d.set_by, d.ended_how])).toEqual([[today(), "you", null]]);
    const events = (await u.supabase.from("application_events").select("kind, to_stage, detail").eq("application_id", id).order("created_at")).data!;
    expect(events.map((e) => e.kind)).toEqual(["created", "stage_changed", "follow_up_date_set"]);
    expect(events[2].detail).toMatchObject({ due: today() });
  });

  it("keeps every date: changed ones, missed ones, and the card moving on", async () => {
    const u = await makeUser();
    const id = await addCard(u);
    await moveStage(u, id, "applied");
    // A date that has passed without a follow-up, then a new one.
    await setFollowUpDate(u, id, addDays(today(), -2));
    expect(columnOf(await card(u, id))).toBe("followup");
    await setFollowUpDate(u, id, addDays(today(), 3));
    expect(columnOf(await card(u, id))).toBe("applied");
    // Choosing the same date again changes nothing.
    await setFollowUpDate(u, id, addDays(today(), 3));
    let list = await dates(u, id);
    expect(list.map((d) => [d.due_on, d.set_by, d.ended_how])).toEqual([
      [addDays(today(), 3), "you", null],
      [addDays(today(), -2), "you", "changed"],
      [addDays(today(), 7), "auto", "changed"],
    ]);
    // Moving on to Interviewing closes the open date and clears the chosen one.
    await moveStage(u, id, "interviewing");
    const app = await card(u, id);
    expect(app.follow_up_chosen_on).toBeNull();
    list = await dates(u, id);
    expect(list[0]).toMatchObject({ due_on: addDays(today(), 3), ended_how: "left_applied" });
    expect(list.filter((d) => !d.ended_at)).toEqual([]);
  });

  it("refuses closed cards and dates out of range", async () => {
    const u = await makeUser();
    const id = await addCard(u);
    await expect(setFollowUpDate(u, id, addDays(today(), 400))).rejects.toThrow("within a year");
    await expect(setFollowUpDate(u, id, "2026-02-30")).rejects.toThrow("does not exist");
    await moveStage(u, id, "closed", "withdrawn");
    await expect(setFollowUpDate(u, id, today())).rejects.toThrow("Reopen");
    const direct = await u.supabase.rpc("set_follow_up_date", { p_application_id: id, p_due: today() });
    expect(direct.error?.message).toMatch(/closed/);
  });

  it("lets candidates read only their own dates, and write them only through the card", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const id = await addCard(a);
    await setFollowUpDate(a, id, today());
    expect((await b.supabase.from("follow_up_dates").select("id").eq("application_id", id)).data).toEqual([]);
    expect((await b.supabase.rpc("set_follow_up_date", { p_application_id: id, p_due: today() })).error?.message).toMatch(/not found/);
    const ins = await a.supabase.from("follow_up_dates").insert({ user_id: a.userId, application_id: id, due_on: today(), set_by: "you" });
    expect(ins.error).not.toBeNull();
    const upd = await a.supabase.from("follow_up_dates").update({ due_on: "2026-01-01" }).eq("application_id", id).select("id");
    expect(upd.data ?? []).toEqual([]);
    const chosen = await a.supabase.from("applications").select("follow_up_chosen_on").eq("id", id).single();
    expect(chosen.data!.follow_up_chosen_on).toBe(today());
  });

  it("puts chosen dates in the email digest", async () => {
    const u = await makeUser();
    const id = await addCard(u);
    await setFollowUpDate(u, id, today());
    const d = await admin.rpc("alert_digest", { p_user: u.userId, p_since: new Date().toISOString() });
    expect(d.error).toBeNull();
    expect((d.data as { follow_ups: { items: { id: string }[] } }).follow_ups.items.map((x) => x.id)).toEqual([id]);
  });

  it("is in the candidate's data export", async () => {
    const u = await makeUser();
    const id = await addCard(u);
    await setFollowUpDate(u, id, today());
    const out = await exportAll(u) as unknown as Record<string, { application_id: string }[]>;
    expect(out.follow_up_dates.map((d) => d.application_id)).toEqual([id]);
  });
});
