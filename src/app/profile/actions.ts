"use server";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { requireUser } from "@/lib/auth";
import { runAction } from "@/lib/action";
import { removeSortRule } from "@/lib/services/sort-rules";
import { FACT_KINDS, preferencesSchema, profileDataSchema, renumberFacts, type Fact } from "@/lib/profile";
import { splitSkills } from "@/lib/skills";
import { approveDraft, deleteCvAndProfile, discardDraft, saveDraft, startManualDraft, updatePreferences, updateSkills, uploadCv } from "@/lib/services/profile";
import { recheckChannels, sourcesEnabled } from "@/lib/services/sources";
import { UserError } from "@/lib/services/types";
import { applyImprovement, previewImprovement, type ImprovePreview } from "@/lib/services/cv-improve";
import { suggestSkills, type SkillSuggestions } from "@/lib/services/skill-suggest";
import { readCvAgain } from "@/lib/services/cv-read-again";
import { huntFailure, setHostedAgreed } from "@/lib/services/hunt";

async function ctx() {
  const { supabase, user } = await requireUser();
  return { supabase, userId: user.id };
}

/** The name a sign-in provider gave, if any. */
function accountNameOf(meta: { full_name?: unknown; name?: unknown }): string {
  return [meta.full_name, meta.name].find((n): n is string => typeof n === "string") ?? "";
}

export async function uploadCvAction(formData: FormData) {
  const { supabase, user } = await requireUser();
  const c = { supabase, userId: user.id };
  const accountName = accountNameOf(user.user_metadata);
  await runAction("/profile", "We read your CV and drafted a profile. Check every field before approving.", async () => {
    const file = formData.get("cv");
    if (!(file instanceof File)) throw new UserError("Choose a CV file to upload.");
    const outcome = await uploadCv(c, file, accountName);
    if (outcome.status !== "parsed") throw new UserError(outcome.message);
  });
}

export async function manualDraftAction() {
  const c = await ctx();
  await runAction("/profile", "Fill in your profile below, then approve it.", () => startManualDraft(c));
}

function readForm(formData: FormData) {
  const get = (k: string) => String(formData.get(k) ?? "");
  const facts: Omit<Fact, "id">[] = [];
  const count = Number(get("fact_count")) || 0;
  for (let i = 0; i < Math.min(count, 200); i++) {
    if (formData.get(`fact_remove_${i}`)) continue;
    const text = get(`fact_text_${i}`).trim();
    const kind = get(`fact_kind_${i}`);
    if (text && (FACT_KINDS as readonly string[]).includes(kind)) facts.push({ kind: kind as Fact["kind"], text });
  }
  const newKind = get("new_fact_kind");
  for (const line of get("new_facts").split("\n")) {
    const text = line.replace(/^\s*[-•*]\s*/, "").trim();
    if (text && (FACT_KINDS as readonly string[]).includes(newKind)) facts.push({ kind: newKind as Fact["kind"], text });
  }
  const years = get("years_experience").trim();
  const data = profileDataSchema.safeParse({
    full_name: get("full_name"), email: get("email"), phone: get("phone"), headline: get("headline"),
    location: get("location"),
    years_experience: years === "" ? null : Number(years),
    skills: splitSkills(get("skills")),
    facts: renumberFacts(facts),
  });
  if (!data.success) throw new UserError("Check your profile: " + data.error.issues[0].path.join(".") + " " + data.error.issues[0].message);
  const prefs = preferencesSchema.safeParse({
    desired_roles: get("desired_roles"), locations: get("locations"), work_arrangement: get("work_arrangement"),
    salary_preference: get("salary_preference"), notice_period: get("notice_period"),
  });
  if (!prefs.success) throw new UserError("Check your preferences: " + prefs.error.issues[0].message);
  return { data: data.data, prefs: prefs.data };
}

/** Run a change made in place on the approved profile; what went wrong is shown beside the field. */
async function changeInPlace(fn: () => Promise<unknown>): Promise<{ error?: string }> {
  try {
    await fn();
    revalidatePath("/profile");
    return {};
  } catch (e) {
    if (e instanceof UserError) return { error: e.message };
    if (e instanceof Error && /account is being deleted/.test(e.message)) return { error: "Your account is being deleted, so changes are no longer saved." };
    console.error("[profile change failed]", e instanceof Error ? e.message.replace(/[0-9a-f-]{36}/gi, "<id>") : "unknown");
    return { error: "Something went wrong. Please try again." };
  }
}

/** Save one line of "What you are looking for" on an approved profile. */
export async function updatePreferenceAction(field: string, value: string): Promise<{ error?: string }> {
  const c = await ctx();
  if (!(field in preferencesSchema.shape) || typeof value !== "string") return { error: "That field cannot be changed here." };
  return changeInPlace(async () => {
    const { rolesChanged } = await updatePreferences(c, { [field]: value });
    if (rolesChanged && sourcesEnabled()) after(() => recheckChannels(c));
  });
}

/** Save the skills on an approved profile. */
export async function updateSkillsAction(skills: string[]): Promise<{ error?: string }> {
  const c = await ctx();
  if (!Array.isArray(skills) || !skills.every((s) => typeof s === "string")) return { error: "Those skills could not be read." };
  return changeInPlace(() => updateSkills(c, skills));
}

/** Show what Improve CV would change. Saves nothing. `agree`: the candidate just agreed to use Job Hunter's AI. */
export async function previewImprovementAction(input: unknown, opts: { useAi: boolean; agree?: boolean }): Promise<{ ok: true; preview: ImprovePreview } | { ok: false; status: number; message: string }> {
  const c = await ctx();
  try {
    if (opts?.agree === true) await setHostedAgreed(c, true);
    return { ok: true, preview: await previewImprovement(c, input, opts?.useAi === true) };
  } catch (e) {
    const { status, message } = huntFailure(e);
    return { ok: false, status, message };
  }
}

/** Skills from the AI for the profile being edited. Nothing is saved: the candidate chooses, then saves as usual. */
export async function suggestSkillsAction(have: string[], opts: { agree?: boolean } = {}): Promise<{ ok: true; skills: SkillSuggestions } | { ok: false; status: number; message: string }> {
  const c = await ctx();
  try {
    if (opts?.agree === true) await setHostedAgreed(c, true);
    return { ok: true, skills: await suggestSkills(c, have) };
  } catch (e) {
    const { status, message } = huntFailure(e);
    return { ok: false, status, message };
  }
}

/** Read the draft's CV again with Job Hunter's AI. `agree`: they just agreed to it; `replaceEdits`: and to lose their changes. */
export async function readCvAgainAction(opts: { agree?: boolean; replaceEdits?: boolean } = {}): Promise<{ ok: true; result: "read" | "same" } | { ok: false; status: number; message: string }> {
  const { supabase, user } = await requireUser();
  const c = { supabase, userId: user.id };
  try {
    if (opts?.agree === true) await setHostedAgreed(c, true);
    const result = await readCvAgain(c, { accountName: accountNameOf(user.user_metadata), replaceEdits: opts?.replaceEdits === true });
    if (result === "read") revalidatePath("/profile");
    return { ok: true, result };
  } catch (e) {
    const { status, message } = huntFailure(e);
    return { ok: false, status, message };
  }
}

/** Save the changes the candidate chose in Improve CV as a new approved version. */
export async function applyImprovementAction(input: unknown, choice: unknown): Promise<{ error?: string }> {
  const c = await ctx();
  return changeInPlace(() => applyImprovement(c, input, choice));
}

export async function discardDraftAction() {
  const c = await ctx();
  await runAction("/profile", "Draft discarded.", () => discardDraft(c));
}

/** Save the draft from one section's Save button, without leaving the page. */
export async function saveDraftQuietAction(formData: FormData): Promise<{ error?: string }> {
  const c = await ctx();
  return changeInPlace(async () => {
    const { data, prefs } = readForm(formData);
    const checked = formData.get("checked");
    await saveDraft(c, data, prefs, typeof checked === "string" ? checked : null);
  });
}

export async function saveDraftAction(formData: FormData) {
  const c = await ctx();
  const intent = String(formData.get("intent") ?? "save");
  await runAction(
    "/profile",
    intent === "approve"
      ? sourcesEnabled() ? "Profile approved. Your 30-day free period has started. Here are open jobs matched to your roles and skills." : "Profile approved. Your 30-day free period has started."
      : "Draft saved.",
    async () => {
      const { data, prefs } = readForm(formData);
      await saveDraft(c, data, prefs);
      if (intent === "approve") await approveDraft(c);
    },
    intent === "approve" ? (sourcesEnabled() ? "/sources" : "/track") : undefined,
  );
}

/** Stop sorting jobs lower for a reason given on Hunt. */
export async function removeSortRuleAction(fd: FormData) {
  const c = await ctx();
  await runAction("/profile", "Removed. Those jobs sort by fit alone again.", () => removeSortRule(c, String(fd.get("id") ?? "")));
}

/** "Delete my CV and profile": a fresh start, after the person ticked that they understand. */
export async function deleteCvProfileAction(formData: FormData) {
  const c = await ctx();
  await runAction("/profile", "Your CV and profile are deleted. Upload a CV or fill in your profile to start again.", async () => {
    if (formData.get("understand") !== "yes") throw new UserError("Tick the box to confirm, then press Delete.");
    await deleteCvAndProfile(c);
  });
}

