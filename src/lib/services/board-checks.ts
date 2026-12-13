import type { SupabaseClient } from "@supabase/supabase-js";
import { matchPosting, rolesFor, type PostingFacts } from "@/lib/fit/match";
import { preferencesSchema, profileDataSchema } from "@/lib/profile";
import { BoardError, type Fetcher, type SourceRef } from "@/lib/sources/boards";
import { readSource, sourceRoles } from "@/lib/sources/read";
import { postingRows } from "./sources";

/**
 * The daily re-check of followed job boards and feeds. Claims those not checked for 20 hours (a few at a
 * time, within a time budget), reads each from the employer's public board or the feed, records the result
 * through the same functions a candidate's own check uses, and brings that board's matches up to
 * date against its owner's approved profile. Uses only the public key and the cron secret.
 */
export type BoardCheckResult = { checked: number; succeeded: number; failed: number; added: number; matched: number };

type Claimed = SourceRef & { source_id: string };

export async function runBoardChecks(o: {
  anon: SupabaseClient; secret: string; fetcher?: Fetcher;
  /** Stop claiming new boards after this long (ms). A board read can take up to 15 s more. */
  budgetMs?: number; batch?: number; maxBoards?: number; now?: () => number;
}): Promise<BoardCheckResult> {
  const now = o.now ?? Date.now;
  const start = now();
  const budget = o.budgetMs ?? 35_000;
  const batch = o.batch ?? 4;
  const maxBoards = o.maxBoards ?? 100;
  const out: BoardCheckResult = { checked: 0, succeeded: 0, failed: 0, added: 0, matched: 0 };
  while (out.checked < maxBoards && now() - start < budget) {
    const claim = await o.anon.rpc("cron_claim_board_checks", { p_secret: o.secret, p_limit: Math.min(batch, maxBoards - out.checked) });
    if (claim.error) throw new Error("claim boards: " + claim.error.message);
    const boards = (claim.data ?? []) as Claimed[];
    if (boards.length === 0) break;
    await Promise.all(boards.map((b) => checkOne(o, b, out)));
  }
  return out;
}

async function checkOne(o: { anon: SupabaseClient; secret: string; fetcher?: Fetcher }, b: Claimed, out: BoardCheckResult) {
  out.checked++;
  try {
    // A ready-made channel keeps only jobs for its owner's roles.
    const inputs = b.feed_url ? await matchInputs(o, b.source_id) : null;
    const postings = await readSource(b, sourceRoles(inputs), o.fetcher);
    const rec = await o.anon.rpc("cron_record_board_fetch", { p_secret: o.secret, p_source: b.source_id, p_postings: postingRows(postings) });
    if (rec.error) throw new Error("record fetch: " + rec.error.message);
    out.succeeded++;
    out.added += (rec.data as { added: number }).added;
  } catch (e) {
    out.failed++;
    const err = e instanceof BoardError ? e : new BoardError("failed", "Could not be read.");
    const rec = await o.anon.rpc("cron_record_board_failure", { p_secret: o.secret, p_source: b.source_id, p_status: err.status, p_error: err.message });
    // The source may have been removed meanwhile; nothing else to do for it.
    if (rec.error && !/source not found|no check in progress/.test(rec.error.message)) throw new Error("record failure: " + rec.error.message);
    return;
  }
  out.matched += await matchBoard(o, b.source_id);
}

type MatchInputs = { profile_version: string; data: unknown; preferences: unknown; postings: (PostingFacts & { id: string })[] };
async function matchInputs(o: { anon: SupabaseClient; secret: string }, sourceId: string): Promise<MatchInputs | null> {
  const inputs = await o.anon.rpc("cron_match_inputs", { p_secret: o.secret, p_source: sourceId });
  if (inputs.error) throw new Error("match inputs: " + inputs.error.message);
  return inputs.data as MatchInputs | null;
}

async function matchBoard(o: { anon: SupabaseClient; secret: string }, sourceId: string): Promise<number> {
  const d = await matchInputs(o, sourceId);
  if (!d || d.postings.length === 0) return 0;
  const profile = profileDataSchema.parse(d.data);
  // Roles from the preferences, or the headline when none are chosen, as on Find jobs.
  const prefs = { ...preferencesSchema.parse(d.preferences ?? {}), desired_roles: rolesFor(d.preferences, d.data) };
  const items = d.postings.map((p) => {
    const m = matchPosting(p, profile, prefs);
    return { id: p.id, level: m.level, match: m };
  });
  const rec = await o.anon.rpc("cron_record_matches", { p_secret: o.secret, p_source: sourceId, p_profile_version: d.profile_version, p_items: items });
  if (rec.error) throw new Error("record matches: " + rec.error.message);
  return rec.data as number;
}
