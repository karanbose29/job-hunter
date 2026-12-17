import { keyOf, ruleValue, SORT_KINDS, SORT_RULES_MAX, type SortKind, type SortRule } from "@/lib/sort-rules";
import { isUuid, maybe, must, UserError, type Ctx } from "./types";

const failed = (what: string, e: { message: string }) => new Error(`${what}: ${e.message}`);

const COLUMNS = "id, kind, value, match_key, created_at";

export async function listSortRules(ctx: Ctx): Promise<SortRule[]> {
  return must(await ctx.supabase.from("hunt_sort_rules").select(COLUMNS).eq("user_id", ctx.userId)
    .order("created_at").order("id").limit(SORT_RULES_MAX), "load sort rules") as SortRule[];
}

/** The skipped posting a reason is about, read from the database so the rule names what the candidate saw. */
async function skippedPosting(ctx: Ctx, foundId: string) {
  if (!isUuid(foundId)) throw new UserError("That job is not in your matches.");
  const res = await ctx.supabase.from("found_jobs").select("id, title, company, location").eq("id", foundId).eq("user_id", ctx.userId).maybeSingle();
  if (res.error) throw failed("load posting", res.error);
  if (!res.data) throw new UserError("That job is not in your matches.");
  return res.data as { id: string; title: string; company: string; location: string | null };
}

export async function skippedJob(ctx: Ctx, foundId: string) {
  return skippedPosting(ctx, foundId).catch(() => null);
}

/** Sort jobs like this posting lower, for the reason given. Adding the same rule twice keeps the first. */
export async function addSortRule(ctx: Ctx, foundId: string, kind: unknown): Promise<SortRule> {
  const k = SORT_KINDS.find((x) => x === kind) as SortKind | undefined;
  if (!k) throw new UserError("Pick a reason.");
  const value = ruleValue(k, await skippedPosting(ctx, foundId));
  if (!value || !keyOf(k, value)) throw new UserError(k === "place" ? "This job does not say where it is." : "That reason does not fit this job.");
  const existing = async () => maybe(await ctx.supabase.from("hunt_sort_rules").select(COLUMNS).eq("user_id", ctx.userId)
    .eq("kind", k).eq("match_key", keyOf(k, value)).maybeSingle(), "load sort rule") as SortRule | null;
  const found = await existing();
  if (found) return found;
  const res = await ctx.supabase.from("hunt_sort_rules").insert({ user_id: ctx.userId, kind: k, value }).select(COLUMNS).single();
  if (res.error) {
    if (/limit reached/.test(res.error.message)) throw new UserError(`You can keep up to ${SORT_RULES_MAX} of these. Remove one on your profile first.`);
    // Added at the same moment elsewhere: it is there either way.
    if (res.error.code === "23505") return (await existing())!;
    throw failed("add sort rule", res.error);
  }
  return res.data as SortRule;
}

export async function removeSortRule(ctx: Ctx, id: string) {
  if (!isUuid(id)) throw new UserError("That rule is not on your list.");
  const res = await ctx.supabase.from("hunt_sort_rules").delete().eq("id", id).eq("user_id", ctx.userId);
  if (res.error) throw failed("remove sort rule", res.error);
}
