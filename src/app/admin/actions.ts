"use server";
/**
 * Everything /admin changes. Each action checks the admin again; each database function checks once more.
 * Actions return to the page they came from (a hidden "back" field), so filters and the open panel stay.
 */
import { runAction } from "@/lib/action";
import { engineTestMessage, testHostedEngine } from "@/lib/services/hosted-test";
import { hostedEngineName, hostedKeyFor, HOSTED_KEY_ENV } from "@/lib/ai/hosted";
import { parseEngineChoice } from "@/lib/admin-engine";
import { adjustedMessage, MAX_CV, MAX_RUNS, parseAmount, type Adjusted } from "@/lib/admin-credits";
import { BATCH_RE, BIN_MAX, bulkResult, readView, TYPE_ABOVE } from "@/lib/admin-people";
import { parsePrice, usd } from "@/lib/admin-usage";
import { isProvider } from "@/lib/ai/providers";
import { requireAdmin } from "@/lib/services/admin-auth";
import { UserError } from "@/lib/services/types";
import { tidyRole } from "@/lib/preference-values";
import { binAccount, purgeAccount, restoreAccount, type BinRow } from "@/lib/services/admin-bin";

const isId = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);

/** The /admin link a form came from, without messages and minus `drop` keys; anything else is plain /admin. */
function backFrom(formData: FormData, drop: string[] = []): string {
  const raw = String(formData.get("back") ?? "");
  if (!/^\/admin(\?[^#]*)?$/.test(raw) || raw.length > 1000) return "/admin";
  const [, query = ""] = raw.split("?");
  const q = new URLSearchParams(query);
  for (const k of ["ok", "err", ...drop]) q.delete(k);
  const s = q.toString();
  return `/admin${s ? `?${s}` : ""}`;
}

// Two actions, not one button value: React replaces the name of a button that runs a server action.
export async function giveAction(formData: FormData) {
  await changeBonus(formData, 5);
}

export async function takeAction(formData: FormData) {
  await changeBonus(formData, -5);
}

async function changeBonus(formData: FormData, delta: 5 | -5) {
  await adjustCredits(formData, { runs: delta, cv: 0 });
}

export async function giveCvAction(formData: FormData) {
  await changeCvBonus(formData, 1);
}

export async function takeCvAction(formData: FormData) {
  await changeCvBonus(formData, -1);
}

async function changeCvBonus(formData: FormData, delta: 1 | -1) {
  await adjustCredits(formData, { runs: 0, cv: delta });
}

export async function otherAmountAction(formData: FormData) {
  const runs = parseAmount(formData.get("runs"), MAX_RUNS);
  const cv = parseAmount(formData.get("cv"), MAX_CV);
  await adjustCredits(formData, runs === null || cv === null ? null : { runs, cv });
}

/** Give or take back credits; the message says what was actually given, which a limit can make less. */
async function adjustCredits(formData: FormData, asked: { runs: number; cv: number } | null) {
  const { supabase } = await requireAdmin();
  const user = formData.get("user");
  const who = String(formData.get("who") ?? "this person").slice(0, 200);
  const note = String(formData.get("note") ?? "").trim().slice(0, 200) || null;
  let got: Adjusted | null = null;
  await runAction(backFrom(formData), () => adjustedMessage(who, asked!, got!), async () => {
    if (!isId(user)) throw new Error("bad user id");
    if (!asked) throw new UserError(`Use whole numbers: runs from -${MAX_RUNS} to ${MAX_RUNS}, CV builds from -${MAX_CV} to ${MAX_CV}. A minus takes back.`);
    if (asked.runs === 0 && asked.cv === 0) throw new UserError("Enter a number of runs or CV builds to give or take back.");
    const { data, error } = await supabase.rpc("admin_adjust_credits", { p_user: user, p_runs: asked.runs, p_cv: asked.cv, p_note: note });
    if (error) {
      if (/being deleted/.test(error.message)) throw new UserError("That account is being deleted, so its credits cannot change.");
      throw new Error(error.message);
    }
    got = data as Adjusted;
  });
}

export async function pauseAction(formData: FormData) {
  await setPaused(formData, true);
}

export async function resumeAction(formData: FormData) {
  await setPaused(formData, false);
}

async function setPaused(formData: FormData, paused: boolean) {
  const { supabase } = await requireAdmin();
  await runAction(backFrom(formData), paused ? "Job Hunter's AI is paused for everyone." : "Job Hunter's AI is on again.", async () => {
    const { error } = await supabase.rpc("admin_set_ai_paused", { p_paused: paused });
    if (error) throw new Error(error.message);
  });
}

export async function binAction(formData: FormData) {
  const a = await requireAdmin();
  const user = formData.get("user");
  const who = String(formData.get("who") ?? "this person").slice(0, 200);
  const reason = String(formData.get("reason") ?? "").trim().slice(0, 200) || null;
  await runAction(backFrom(formData, ["user"]), `Moved ${who} to the bin. They cannot sign in, and their account is deleted in 30 days unless you restore it.`, async () => {
    if (!isId(user)) throw new Error("bad user id");
    await binAccount(a, user, reason);
  });
}

export async function restoreAction(formData: FormData) {
  const a = await requireAdmin();
  const user = formData.get("user");
  const who = String(formData.get("who") ?? "this person").slice(0, 200);
  await runAction("/admin?tab=bin", `Restored ${who}. They can sign in again.`, async () => {
    if (!isId(user)) throw new Error("bad user id");
    await restoreAccount(a, user);
  });
}

export async function purgeAction(formData: FormData) {
  const a = await requireAdmin();
  const user = formData.get("user");
  const confirm = String(formData.get("confirm") ?? "").slice(0, 320);
  await runAction("/admin?tab=bin", "Deleted that account for good, with its CV files.", async () => {
    if (!isId(user)) throw new Error("bad user id");
    if (!confirm.trim()) throw new UserError("Type their email to delete them.");
    await purgeAccount(a, user, confirm);
  });
}

export async function emptyBinAction(formData: FormData) {
  const a = await requireAdmin();
  const typed = String(formData.get("confirm") ?? "").trim().toLowerCase();
  let n = 0;
  await runAction("/admin?tab=bin", () => `Emptied the bin: deleted ${n} ${n === 1 ? "account" : "accounts"} for good.`, async () => {
    if (typed !== "empty bin") throw new UserError("Type empty bin to delete everyone in the bin.");
    const { data, error } = await a.supabase.rpc("admin_list_bin");
    if (error) throw new Error(error.message);
    for (const r of (data ?? []) as BinRow[]) {
      await purgeAccount(a, r.user_id, "empty bin");
      n++;
    }
  });
}

/** The provider and model chosen under "Change AI…", with its key set; else a message saying why not. */
function chosenEngine(formData: FormData) {
  const engine = parseEngineChoice(formData.get("engine"), formData.get("openrouter_model"));
  if (!engine) throw new UserError("Choose a provider and model from the list. An OpenRouter model id looks like google/gemini-3.5-flash-lite.");
  if (!hostedKeyFor(engine.provider)) throw new UserError(`There is no key for ${hostedEngineName(engine)}. Add ${HOSTED_KEY_ENV[engine.provider]} in Vercel and redeploy first.`);
  return engine;
}

export async function testEngineAction(formData: FormData) {
  await requireAdmin();
  let text = "";
  await runAction(backFrom(formData), () => text, async () => {
    const engine = chosenEngine(formData);
    const msg = engineTestMessage(hostedEngineName(engine), await testHostedEngine(engine));
    if (!msg.ok) throw new UserError(msg.text);
    text = msg.text;
  });
}

export async function switchEngineAction(formData: FormData) {
  const { supabase } = await requireAdmin();
  let name = "";
  await runAction(backFrom(formData), () => `Job Hunter's AI now runs on ${name}. Anyone who has not agreed to this company is asked before their next draft.`, async () => {
    const engine = chosenEngine(formData);
    name = hostedEngineName(engine);
    const { error } = await supabase.rpc("admin_set_hosted_engine", { p_provider: engine.provider, p_model: engine.model });
    if (error) throw /already in use/.test(error.message) ? new UserError(`Job Hunter's AI already runs on ${name}.`) : new Error(error.message);
  });
}

export async function approveTitleAction(formData: FormData) {
  await reviewTitle(formData, true);
}

export async function rejectTitleAction(formData: FormData) {
  await reviewTitle(formData, false);
}

async function reviewTitle(formData: FormData, approve: boolean) {
  const { supabase } = await requireAdmin();
  const key = String(formData.get("key") ?? "").slice(0, 200);
  const name = tidyRole(String(formData.get("title") ?? "").replace(/,/g, " ").slice(0, 80));
  await runAction("/admin?tab=titles", approve ? `Added "${name}" to everyone's role list.` : "Rejected that title. No one else will see it.", async () => {
    if (!key) throw new Error("no title key");
    if (approve && !/\p{L}/u.test(name)) throw new UserError("Give the title at least one letter.");
    const { error } = await supabase.rpc("admin_review_role_title", { p_key: key, p_approve: approve, p_title: approve ? name : null });
    if (error) throw new Error(error.message);
  });
}


/** The people a bulk change names: ticked ids, or everyone matching the filter in the page link it came from. */
function bulkTargets(formData: FormData): { users: string[] | null; filter: Record<string, string> | null; expect: number } {
  const expect = Number(formData.get("expect"));
  if (!Number.isInteger(expect) || expect < 1 || expect > 10000) throw new Error("bad expected count");
  if (expect > TYPE_ABOVE && String(formData.get("typed") ?? "").replace(/[\s,]/g, "") !== String(expect)) {
    throw new UserError(`Type ${expect} to confirm a change for that many people.`);
  }
  if (formData.get("scope") === "all") {
    const back = backFrom(formData);
    const sp = Object.fromEntries(new URLSearchParams(back.split("?")[1] ?? ""));
    const filter = Object.fromEntries(Object.entries(readView(sp).filter).filter(([, v]) => v)) as Record<string, string>;
    return { users: null, filter, expect };
  }
  const users = String(formData.get("ids") ?? "").split(",").filter(isId);
  if (users.length === 0 || users.length > 100) throw new UserError("Tick the people to change first.");
  return { users, filter: null, expect };
}

/** A refusal from a bulk function, in words. */
function bulkError(message: string): Error {
  const changed = /count changed: (\d+)/.exec(message);
  if (changed) return new UserError(`The number of people changed to ${changed[1]} while you were confirming. Nothing was changed; check the list and try again.`);
  if (/no one to change/.test(message)) return new UserError("No one to change: they may have been binned or are being deleted.");
  if (/bad batch label/.test(message)) return new UserError("Use up to 40 letters, numbers, spaces, dots or dashes for the folder name, starting with a letter or number.");
  return new Error(message);
}

export async function bulkCreditsAction(formData: FormData) {
  const { supabase } = await requireAdmin();
  const kind = formData.get("kind") === "cv" ? "cv" : "runs";
  const amount = parseAmount(formData.get("amount"), kind === "runs" ? MAX_RUNS : MAX_CV);
  const note = String(formData.get("note") ?? "").trim().slice(0, 200) || null;
  let text = "";
  await runAction(backFrom(formData), () => text, async () => {
    if (amount === null || amount === 0) throw new UserError(kind === "runs" ? `Enter a whole number of runs from -${MAX_RUNS} to ${MAX_RUNS}, not 0.` : `Enter a whole number of CV builds from -${MAX_CV} to ${MAX_CV}, not 0.`);
    const t = bulkTargets(formData);
    const { data, error } = await supabase.rpc("admin_bulk_adjust", {
      p_users: t.users, p_filter: t.filter, p_runs: kind === "runs" ? amount : 0, p_cv: kind === "cv" ? amount : 0, p_note: note, p_expect: t.expect,
    });
    if (error) throw bulkError(error.message);
    text = bulkResult(kind, amount, data as { people: number; runs: number; cv: number; capped: number });
  });
}

export async function setBatchAction(formData: FormData) {
  const { supabase } = await requireAdmin();
  const batch = String(formData.get("batch") ?? "").trim().replace(/\s+/g, " ");
  let n = 0;
  await runAction(backFrom(formData), () => batch ? `Moved ${n} ${n === 1 ? "person" : "people"} to folder "${batch}".` : `Took ${n} ${n === 1 ? "person" : "people"} out of their folder.`, async () => {
    if (batch && !BATCH_RE.test(batch)) throw bulkError("bad batch label");
    const t = bulkTargets(formData);
    const { data, error } = await supabase.rpc("admin_set_batch", { p_users: t.users, p_filter: t.filter, p_batch: batch || null, p_expect: t.expect });
    if (error) throw bulkError(error.message);
    n = Number(data) || 0;
  });
}

/**
 * Rename a folder, or delete it (an empty new name): everyone in it moves together, and only if the
 * folder still has the number of people the page showed.
 */
export async function renameFolderAction(formData: FormData) {
  const { supabase } = await requireAdmin();
  const from = String(formData.get("from") ?? "").trim();
  const to = formData.get("delete") ? "" : String(formData.get("to") ?? "").trim().replace(/\s+/g, " ");
  const expect = Number(formData.get("expect"));
  let n = 0;
  const back = backFrom(formData).replace(/([?&])batch=[^&]*&?/, "$1").replace(/[?&]$/, "");
  await runAction(back, () => to ? `Renamed folder "${from}" to "${to}" for ${n} ${n === 1 ? "person" : "people"}.` : `Deleted folder "${from}". Its ${n} ${n === 1 ? "person is" : "people are"} now in No folder.`, async () => {
    if (!from || !BATCH_RE.test(from)) throw new Error("bad folder");
    if (to && !BATCH_RE.test(to)) throw bulkError("bad batch label");
    if (to === from) throw new UserError("That is the folder's name already.");
    if (!Number.isInteger(expect) || expect < 1) throw new Error("bad expected count");
    const { data, error } = await supabase.rpc("admin_set_batch", { p_users: null, p_filter: { batch: from }, p_batch: to || null, p_expect: expect });
    if (error) throw bulkError(error.message);
    n = Number(data) || 0;
  });
}

/**
 * Move the ticked people to the bin: at most 50, never "all matching", with a reason and the number
 * typed. Each goes through the same checks as one person: you and other admins are skipped. Anyone
 * binned can be restored for 30 days.
 */
export async function bulkBinAction(formData: FormData) {
  const a = await requireAdmin();
  const reason = String(formData.get("reason") ?? "").trim().slice(0, 200);
  let text = "";
  await runAction(backFrom(formData, ["user"]), () => text, async () => {
    if (formData.get("scope") !== "ids") throw new UserError("Tick the people to move to the bin; it does not work on everyone matching.");
    const users = [...new Set(String(formData.get("ids") ?? "").split(",").filter(isId))];
    if (users.length === 0) throw new UserError("Tick the people to move to the bin first.");
    if (users.length > BIN_MAX) throw new UserError(`Move at most ${BIN_MAX} people to the bin at a time.`);
    if (Number(formData.get("expect")) !== users.length || String(formData.get("typed") ?? "").replace(/[\s,]/g, "") !== String(users.length)) {
      throw new UserError(`Type ${users.length} to confirm.`);
    }
    if (!reason) throw new UserError("Give a reason, such as spam or a test account.");
    let moved = 0;
    const skipped = new Map<string, number>();
    const skip = (why: string) => skipped.set(why, (skipped.get(why) ?? 0) + 1);
    for (const user of users) {
      if (user === a.user.id) { skip("you"); continue; }
      try {
        await binAccount(a, user, reason);
        moved++;
      } catch (e) {
        if (!(e instanceof UserError)) throw e;
        skip(/admin/.test(e.message) ? "admins" : /already in the bin/.test(e.message) ? "already in the bin" : /deleting/.test(e.message) ? "deleting their own account" : "no longer there");
      }
    }
    const rest = [...skipped].map(([why, k]) => `${k} ${why === "you" ? "(you)" : why}`).join(", ");
    if (moved === 0) throw new UserError(`No one was moved to the bin. Skipped: ${rest}.`);
    text = `Moved ${moved} ${moved === 1 ? "person" : "people"} to the bin. They cannot sign in, and are deleted in 30 days unless you restore them.${rest ? ` Skipped: ${rest}.` : ""}`;
  });
}

/** Set or clear the price of one model, in US$ per million tokens, for /admin's cost estimate. */
export async function setAiPriceAction(formData: FormData) {
  const { supabase } = await requireAdmin();
  const [provider, model] = String(formData.get("model") ?? "").split(" ");
  const pin = parsePrice(formData.get("in")), pout = parsePrice(formData.get("out"));
  await runAction("/admin?tab=ai", pin === null && pout === null ? "Price cleared." : "Price saved. The costs now use it.", async () => {
    if (!isProvider(provider) || !model) throw new Error("bad model");
    if (pin === "bad" || pout === "bad") throw new UserError("Enter each price as US$ per million tokens, such as 0.10, from 0 to 1,000.");
    if ((pin === null) !== (pout === null)) throw new UserError("Enter both prices, input and output, or clear both.");
    const { error } = await supabase.rpc("admin_set_ai_price", { p_provider: provider, p_model: model, p_in: pin, p_out: pout });
    if (error) throw new Error(error.message);
  });
}

/** The prepaid budget and the day it started, for "left of $20". */
export async function setAiBudgetAction(formData: FormData) {
  const { supabase } = await requireAdmin();
  const amount = parsePrice(formData.get("amount"));
  const since = String(formData.get("since") ?? "");
  await runAction("/admin?tab=ai", () => `Budget set to ${usd(typeof amount === "number" ? amount : 0)} from ${since}.`, async () => {
    if (amount === null || amount === "bad") throw new UserError("Enter the budget in US$, such as 20.");
    if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(since)) throw new UserError("Pick the day the budget started.");
    const { error } = await supabase.rpc("admin_set_ai_budget", { p_amount: amount, p_since: since });
    if (error) throw /bad start date/.test(error.message) ? new UserError("Pick a start day this year, not in the future.") : new Error(error.message);
  });
}
