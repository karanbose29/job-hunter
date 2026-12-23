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
import { resendBatch } from "@/lib/alerts/email";
import { readCatalogCompany } from "@/lib/services/catalog";
import { anonClient } from "@/lib/supabase/anon";
import { runCvReplay } from "@/lib/services/cv-replay";
import { BOARD_RE, companyFromBoard, parseBoardInput } from "@/lib/sources/boards";
import { siteOrigin } from "@/lib/site-origin";
import {
  groupSlug, INVITE_DAYS, INVITE_DEFAULTS, inviteEmail, inviteSummary, MAX_EMAILS, MAX_GROUP_USES, MAX_INVITE_CV, MAX_INVITE_RUNS,
  parseCount, parseEmails, parseNames, personalLink, type InviteResult,
} from "@/lib/invites";

const isId = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);

/** Approve a learning label (making its rule) or ignore it. The database checks the admin and the label again. */
export async function approveLearningAction(formData: FormData) {
  await reviewLearning(formData, true);
}

export async function ignoreLearningAction(formData: FormData) {
  await reviewLearning(formData, false);
}

async function reviewLearning(formData: FormData, approve: boolean) {
  const { supabase } = await requireAdmin();
  const type = String(formData.get("type") ?? "").slice(0, 40);
  const label = String(formData.get("label") ?? "").slice(0, 80);
  const display = String(formData.get("display") ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
  const section = String(formData.get("section") ?? "").slice(0, 20) || null;
  const board = parseBoardInput(String(formData.get("board") ?? "").slice(0, 300));
  const back = backFrom(formData);
  await runAction(back, approve ? `Approved "${display || label}". It applies to the next CV read.` : `Ignored "${display || label}".`, async () => {
    if (!type || !label) throw new Error("no label");
    if (approve && type === "external_job_company" && !board) throw new UserError("Paste the company's Greenhouse, Lever or Ashby jobs link, or type provider:board, such as greenhouse:acme.");
    const { error } = await supabase.rpc("admin_review_learning", {
      p_type: type, p_label: label, p_approve: approve, p_display: display || null, p_section: section,
      p_provider: board?.provider ?? null, p_board: board?.board ?? null,
    });
    if (error) {
      if (/choose a section|give a short name|give the job board|label not found/.test(error.message)) throw new UserError(error.message.replace(/^./, (c) => c.toUpperCase()) + ".");
      throw new Error(error.message);
    }
  });
}

/**
 * Run the CV replay now, on the server, with the nightly job's secret: the admin sees only the totals.
 * Useful right after approving rules.
 */
export async function runReplayAction(formData: FormData) {
  await requireAdmin();
  const secret = process.env.CRON_SECRET;
  let summary = "";
  await runAction(backFrom(formData), () => summary, async () => {
    if (!secret) throw new UserError("CRON_SECRET is not set on this server, so the replay cannot read CVs.");
    const run = await runCvReplay({ anon: anonClient(), secret, source: "manual_admin", budgetMs: 40_000 });
    summary = run.evaluated === 0
      ? "Replay done: no CVs with an approved profile to compare yet."
      : `Replay done: ${run.evaluated} ${run.evaluated === 1 ? "CV" : "CVs"} read again, ${run.overall ?? 0}% overall${run.complete ? "" : " (stopped at the time limit)"}.`;
  });
}

/** Turn a learning rule off, or back on. */
export async function setLearningRuleAction(formData: FormData) {
  const { supabase } = await requireAdmin();
  const kind = String(formData.get("kind") ?? "");
  const id = String(formData.get("id") ?? "");
  const on = formData.get("on") === "1";
  await runAction(backFrom(formData), on ? "Rule turned on. It applies to the next CV read." : "Rule turned off. It no longer applies.", async () => {
    if (!isId(id) || !["heading", "skill"].includes(kind)) throw new Error("bad rule");
    const { error } = await supabase.rpc("admin_set_learning_rule", { p_kind: kind, p_id: id, p_active: on });
    if (error) throw new Error(error.message);
  });
}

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

/** Mark one account as a test account, or back as a real one. Test accounts are left out of the funnel and tagged in PostHog. */
export async function setTestAction(formData: FormData) {
  const { supabase } = await requireAdmin();
  const user = formData.get("user");
  const who = String(formData.get("who") ?? "this person").slice(0, 200);
  const test = formData.get("test") === "1";
  await runAction(backFrom(formData), () => (test ? `Marked ${who} as a test account.` : `Marked ${who} as a real account.`), async () => {
    if (!isId(user)) throw new Error("bad user id");
    const { error } = await supabase.rpc("admin_set_test", { p_user: user, p_test: test });
    if (error) {
      if (/no one to change/.test(error.message)) throw new UserError("That account is in the bin or was deleted, so it cannot change.");
      throw new Error(error.message);
    }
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

// ---------- beta invites ----------

type MadeInvite = {
  email: string; code: string | null; status: "new" | "pending" | "has_account" | "bad_email";
  bonus_runs: number | null; bonus_cv: number | null; expires_at: string | null; first_name: string | null;
};

/** Make personal invites for the pasted emails and send each one from hello@job-hunter.tech. */
export async function sendInvitesAction(formData: FormData) {
  const { supabase } = await requireAdmin();
  const { emails, bad, tooMany } = parseEmails(formData.get("emails"));
  const runs = parseCount(formData.get("runs"), MAX_INVITE_RUNS, INVITE_DEFAULTS.runs);
  const cv = parseCount(formData.get("cv"), MAX_INVITE_CV, INVITE_DEFAULTS.cv);
  const group = groupSlug(formData.get("group"));
  let summary = "";
  let dailyLimit = false;
  await runAction("/admin?tab=invites", () => summary, async () => {
    if (tooMany) throw new UserError(`Send at most ${MAX_EMAILS} invites at a time.`);
    if (emails.length === 0) throw new UserError(bad.length ? "None of those are email addresses." : "Add at least one email address.");
    if (runs === null || cv === null) throw new UserError(`Use whole numbers: 0 to ${MAX_INVITE_RUNS} extra runs and 0 to ${MAX_INVITE_CV} extra CV builds.`);
    const names = parseNames(formData.get("names"));
    const { data, error } = await supabase.rpc("admin_create_invites", {
      p_emails: emails, p_names: emails.map((e) => names[e] ?? null), p_group: group || null, p_runs: runs, p_cv: cv,
    });
    if (error) throw new Error(error.message);
    const origin = await siteOrigin();
    const key = process.env.RESEND_API_KEY;
    const results: InviteResult[] = [];
    const toSend: { code: string; email: string; mail: ReturnType<typeof inviteEmail> }[] = [];
    for (const r of (data ?? []) as MadeInvite[]) {
      if (r.status === "has_account" || r.status === "bad_email" || !r.code) {
        results.push({ email: r.email, status: r.status === "has_account" ? "has_account" : "bad_email" });
        continue;
      }
      toSend.push({
        code: r.code, email: r.email,
        mail: inviteEmail({
          url: personalLink(origin, r.code), runs: r.bonus_runs ?? runs, cv: r.bonus_cv ?? cv, firstName: r.first_name,
          expires: r.expires_at ? new Date(r.expires_at) : new Date(Date.now() + INVITE_DAYS * 86_400_000),
        }),
      });
    }
    // One request for the whole send (up to 100): Resend checks the batch, then sends all of it or none.
    const sent = key ? await resendBatch(key, toSend.map((t) => ({ to: t.email, ...t.mail }))) : null;
    const status: "sent" | "failed" | "not_sent" = !sent ? "not_sent" : sent.ok ? "sent" : "failed";
    for (const t of toSend) results.push({ email: t.email, status });
    if (toSend.length) await supabase.rpc("admin_invite_sent", { p_codes: toSend.map((t) => t.code), p_status: status });
    dailyLimit = !!sent && !sent.ok && /429/.test(sent.error);
    summary = inviteSummary(results, bad.length, dailyLimit);
  });
}

/** Create a group link, or change one: its bonus, use limit, or turn it on or off. */
export async function saveGroupLinkAction(formData: FormData) {
  const { supabase } = await requireAdmin();
  const group = groupSlug(formData.get("group"));
  const runs = parseCount(formData.get("runs"), MAX_INVITE_RUNS, INVITE_DEFAULTS.runs);
  const cv = parseCount(formData.get("cv"), MAX_INVITE_CV, INVITE_DEFAULTS.cv);
  const uses = parseCount(formData.get("uses"), MAX_GROUP_USES, INVITE_DEFAULTS.uses, 1);
  const active = formData.get("active") !== "off";
  const isNew = formData.get("new") === "1";
  await runAction("/admin?tab=invites", () => isNew ? `Made the group link for "${group}". Copy it from the list below.` : active ? `Saved the group link "${group}".` : `Turned off the group link "${group}". People who open it can still sign up, without the bonus.`, async () => {
    if (!group) throw new UserError("Name the group, such as pm-jobs-bengaluru.");
    if (runs === null || cv === null) throw new UserError(`Use whole numbers: 0 to ${MAX_INVITE_RUNS} extra runs and 0 to ${MAX_INVITE_CV} extra CV builds.`);
    if (uses === null) throw new UserError(`The use limit is a whole number from 1 to ${MAX_GROUP_USES}.`);
    const { error } = await supabase.rpc("admin_save_group_link", { p_group: group, p_runs: runs, p_cv: cv, p_max: uses, p_active: active });
    if (error) {
      if (/name taken/.test(error.message)) throw new UserError("That name is taken. Pick another.");
      throw new Error(error.message);
    }
  });
}

/** Stop an unused personal invite from working, and delete its email address. */
export async function revokeInviteAction(formData: FormData) {
  const { supabase } = await requireAdmin();
  const id = formData.get("invite");
  await runAction("/admin?tab=invites", "Revoked that invite. The link no longer works, and its email address is deleted.", async () => {
    if (!isId(id)) throw new Error("bad invite id");
    const { error } = await supabase.rpc("admin_revoke_invite", { p_id: id });
    if (error) {
      if (/already used/.test(error.message)) throw new UserError("That invite was already used or revoked.");
      throw new Error(error.message);
    }
  });
}

// ---------- Insiders and friend invites ----------

/** Pay or refuse a friend invite held because the two profiles looked alike. The 5-friend limit still applies. */
export async function decideFriendInviteAction(formData: FormData) {
  const { supabase } = await requireAdmin();
  const friend = formData.get("friend");
  const pay = formData.get("pay") === "1";
  let result = "";
  await runAction("/admin?tab=insiders", () => result === "paid" ? "Paid: both people got 5 extra runs."
    : result === "capped" ? "Not paid: the person who invited them already has 5 friends counted."
    : "Refused. Nobody gets extra runs for this invite.", async () => {
    if (!isId(friend)) throw new Error("bad friend id");
    const { data, error } = await supabase.rpc("admin_decide_referral", { p_friend: friend, p_pay: pay });
    if (error) {
      if (/only a referral being checked/.test(error.message)) throw new UserError("That invite was already decided.");
      throw new Error(error.message);
    }
    result = String(data);
  });
}

// ---------- sources: Job Hunter's company list ----------

const CATALOG_PROVIDERS = ["greenhouse", "lever", "ashby", "smartrecruiters"] as const;
type CatalogProvider = (typeof CATALOG_PROVIDERS)[number];

/** Read one catalog company now, and say what happened. Needs CRON_SECRET, as the morning run does. */
async function syncNow(supabase: Awaited<ReturnType<typeof requireAdmin>>["supabase"], id: string): Promise<string> {
  const secret = process.env.CRON_SECRET;
  if (!secret) throw new UserError("Sync needs CRON_SECRET, which is not set here.");
  const { data, error } = await supabase.rpc("admin_start_catalog_check", { p_id: id });
  if (error) {
    if (/check running/.test(error.message)) throw new UserError("That company is being read right now. Try again in a minute.");
    throw new Error(error.message);
  }
  const c = ((data ?? []) as { company_id: string; provider: CatalogProvider; board: string; company: string }[])[0];
  if (!c) throw new Error("no check started");
  const { failed, added } = await readCatalogCompany({ anon: anonClient(), secret }, c);
  const { data: row } = await supabase.from("catalog_companies").select("last_found, last_error").eq("id", id).maybeSingle();
  if (failed) return `Could not read ${c.company}: ${row?.last_error ?? "the board did not answer"}`;
  const open = row?.last_found ?? 0;
  return `Read ${c.company}: ${open} open ${open === 1 ? "job" : "jobs"}${added ? `, ${added} new` : ""}. Candidates get new matches at the next morning run.`;
}

export async function syncCatalogAction(formData: FormData) {
  const { supabase } = await requireAdmin();
  const id = formData.get("company");
  let text = "";
  await runAction(backFrom(formData), () => text, async () => {
    if (!isId(id)) throw new Error("bad company id");
    text = await syncNow(supabase, id);
  });
}

export async function setCatalogActiveAction(formData: FormData) {
  const { supabase } = await requireAdmin();
  const id = formData.get("company");
  const active = formData.get("active") === "on";
  const name = String(formData.get("name") ?? "that company").slice(0, 200);
  await runAction(backFrom(formData), active ? `Resumed ${name}. It is read again from the next morning run.` : `Paused ${name}. It is not read until you resume it; its jobs stay as they are.`, async () => {
    if (!isId(id)) throw new Error("bad company id");
    const { error } = await supabase.rpc("admin_set_catalog_active", { p_id: id, p_active: active });
    if (error) throw new Error(error.message);
  });
}

/** Add a company to Job Hunter's list, from a board link or a provider and board name, and read it straight away. */
export async function addCatalogAction(formData: FormData) {
  const { supabase } = await requireAdmin();
  const raw = String(formData.get("board") ?? "").trim();
  const chosen = String(formData.get("provider") ?? "");
  const parsed = parseBoardInput(raw);
  const provider = (parsed?.provider ?? chosen) as CatalogProvider;
  const board = parsed?.board ?? raw;
  const company = String(formData.get("name") ?? "").trim().slice(0, 200) || (BOARD_RE.test(board) ? companyFromBoard(board) : "");
  let text = "";
  await runAction(backFrom(formData), () => text, async () => {
    if (!CATALOG_PROVIDERS.includes(provider)) throw new UserError("Pick the board's provider, or paste the board's link.");
    if (!BOARD_RE.test(board)) throw new UserError("That is not a board name. Paste the board's link, such as https://boards.greenhouse.io/acme, or just acme.");
    const { data, error } = await supabase.rpc("admin_add_catalog_company", { p_provider: provider, p_board: board, p_company: company });
    if (error) {
      if (/already listed/.test(error.message)) throw new UserError(`${company} is already on the list.`);
      throw new Error(error.message);
    }
    try {
      text = `Added ${company}. ${await syncNow(supabase, data as string)}`;
    } catch (e) {
      text = `Added ${company}. It is read at the next morning run${e instanceof UserError ? ` (${e.message})` : ""}.`;
    }
  });
}
