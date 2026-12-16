import { engineName, isProvider } from "@/lib/ai/providers";

/** One line of /admin's change log (migration 20261226100000_admin_controls.sql: admin_list_log). */
export type LogRow = { at: string; action: string; amount: number | null; admin_email: string | null; target_email: string | null; target_name: string | null; detail?: string | null };

/** "anthropic claude-haiku-5-5", as admin_set_hosted_engine logs it, as "Anthropic Claude Haiku 5.5". */
function engineLabel(detail: string | null | undefined): string {
  const [provider, model] = (detail ?? "").split(" ");
  return isProvider(provider) && model ? engineName(provider, model) : detail || "another model";
}

/** What a log entry says, in plain words. An account deleted since shows as "a deleted account". */
export function describeLog(r: LogRow): string {
  const who = r.target_name ?? r.target_email ?? "a deleted account";
  const n = Math.abs(r.amount ?? 0);
  const up = (r.amount ?? 0) > 0;
  const note = r.detail ? ` ("${r.detail}")` : "";
  switch (r.action) {
    case "bonus": return (up ? `Gave ${n} Prepare ${n === 1 ? "run" : "runs"} to ${who}` : `Took back ${n} Prepare ${n === 1 ? "run" : "runs"} from ${who}`) + note;
    case "cv_bonus": return (up ? `Gave ${n} free CV ${n === 1 ? "build" : "builds"} to ${who}` : `Took back ${n} free CV ${n === 1 ? "build" : "builds"} from ${who}`) + note;
    case "pause": return "Paused Job Hunter's AI for everyone";
    case "resume": return "Turned Job Hunter's AI back on";
    case "role_approve": return `Approved the role title "${r.detail ?? ""}"`;
    case "role_reject": return `Rejected the role title "${r.detail ?? ""}"`;
    case "bin": return `Moved ${who} to the bin${r.detail ? ` ("${r.detail}")` : ""}`;
    case "restore": return `Restored ${who} from the bin`;
    case "purge": return "Deleted a binned account for good";
    case "engine": return `Switched Job Hunter's AI to ${engineLabel(r.detail)}`;
    default: return r.action;
  }
}

/** A count from the database, or `fallback` when it is missing or not a number, so /admin never shows NaN. */
function count(v: unknown, fallback = 0): number {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : fallback;
}

/** "X of Y used" for free CV builds: one free build plus any extra given on /admin. */
export function cvBuildLine(used: unknown, bonus: unknown): { used: number; allowed: number; bonus: number; text: string } {
  const u = count(used), b = count(bonus);
  return { used: u, allowed: 1 + b, bonus: b, text: `${u} of ${1 + b} used` };
}

/** Prepare runs used this month, never NaN. */
export function runsUsed(v: unknown): number {
  return count(v);
}
