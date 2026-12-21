/**
 * What /admin cannot show because production's database is behind the code: a migration that was
 * not applied. Each part of the page reads its own database function; when one fails, or answers
 * without a field the page needs, it is named here so the page can warn instead of showing blanks.
 */
export type AdminReads = {
  accounts: { error: unknown; first: Record<string, unknown> | null };
  summary: { error: unknown; data: unknown };
  log: { error: unknown };
  bank: { error: unknown };
  bin?: { error: unknown };
  engine?: { error: unknown };
  people?: { error: unknown };
  usage?: { error: unknown };
  funnel?: { error: unknown };
  invites?: { error: unknown };
  sources?: { error: unknown };
  learning?: { error: unknown };
  learningRules?: { error: unknown };
  replay?: { error: unknown };
};

export function missingDbChanges(r: AdminReads): string[] {
  const out: string[] = [];
  const summary = r.summary.data && typeof r.summary.data === "object" ? (r.summary.data as Record<string, unknown>) : null;
  if (r.summary.error) out.push("the totals at the top");
  else if (summary && !("paused" in summary)) out.push("the pause switch (admin controls)");
  if (r.accounts.first && !("cv_used" in r.accounts.first && "cv_bonus" in r.accounts.first)) out.push("free CV build counts (admin controls)");
  if (r.accounts.first && !("is_test" in r.accounts.first)) out.push("marking test accounts (test accounts)");
  if (r.log.error) out.push("recent changes (admin controls)");
  if (r.bank.error) out.push("role titles to review (role title bank)");
  if (r.bin?.error) out.push("the bin (admin bin)");
  if (r.engine?.error) out.push("the AI provider (hosted provider)");
  if (r.people?.error) out.push("the people table, filters and bulk changes (admin console)");
  if (r.usage?.error) out.push("AI use and spend (AI usage)");
  if (r.funnel?.error) out.push("the candidate funnel (admin funnel)");
  if (r.invites?.error) out.push("invites and group links (beta invites)");
  if (r.sources?.error) out.push("job sources (admin sources)");
  if (r.learning?.error) out.push("CV reader accuracy and learning signals (learning signals)");
  if (r.learningRules?.error) out.push("the learning review queue and rules (learning rules)");
  if (r.replay?.error) out.push("the nightly CV replay (CV replay runs)");
  return out;
}
