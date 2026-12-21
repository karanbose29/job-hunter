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
    case "batch": return r.detail ? `Moved ${who} to folder "${r.detail}"` : `Took ${who} out of their folder`;
    case "test_flag": return r.detail === "test" ? `Marked ${who} as a test account` : `Marked ${who} as a real account`;
    case "bulk_credits": return bulkCreditsLine(r);
    case "bulk_batch": {
      const d = readJson(r.detail);
      const label = typeof d.batch === "string" ? d.batch : "";
      return (label ? `Moved ${people(r.amount)} to folder "${label}"` : `Took ${people(r.amount)} out of their folder`) + filterNote(d);
    }
    case "ai_price": {
      const [provider, model, pin, pout] = (r.detail ?? "").split(" ");
      const name = engineLabel(`${provider} ${model}`);
      return pin ? `Set the price of ${name} to $${pin} in and $${pout} out per million tokens` : `Cleared the price of ${name}`;
    }
    case "ai_budget": {
      const [amount, since] = (r.detail ?? "").split(" ");
      return `Set the AI budget to $${amount} from ${since}`;
    }
    case "invites": {
      const [group, runs, cv] = (r.detail ?? "").split(" ");
      const bonus = [Number(runs) ? `${runs} extra ${runs === "1" ? "run" : "runs"}` : "", Number(cv) ? `${cv} extra CV ${cv === "1" ? "build" : "builds"}` : ""].filter(Boolean).join(" and ");
      return `Made ${r.amount ?? 0} ${r.amount === 1 ? "invite" : "invites"}${bonus ? ` with ${bonus}` : ""}${group ? ` for group "${group}"` : ""}`;
    }
    case "group_link": {
      const [group, runs, cv, state] = (r.detail ?? "").split(" ");
      return state === "off" ? `Turned off the group link "${group}"` : `Saved the group link "${group}": ${runs} extra ${runs === "1" ? "run" : "runs"}, ${cv} extra CV ${cv === "1" ? "build" : "builds"}, up to ${people(r.amount)}`;
    }
    case "invite_revoke": return "Revoked an invite";
    case "catalog_add": return `Added ${r.detail ?? "a company"} to Job Hunter's company list`;
    case "catalog_pause": return `Paused reading ${r.detail ?? "a company"}`;
    case "catalog_resume": return `Resumed reading ${r.detail ?? "a company"}`;
    case "catalog_sync": return `Read ${r.detail ?? "a company"}'s board now`;
    case "learning_approve": return `Approved the learning label ${r.detail ?? ""}`;
    case "learning_ignore": return `Ignored the learning label ${r.detail ?? ""}`;
    case "learning_rule_on": return `Turned on the rule ${r.detail ?? ""}`;
    case "learning_rule_off": return `Turned off the rule ${r.detail ?? ""}`;
    default: return r.action;
  }
}

const people = (n: number | null) => `${(n ?? 0).toLocaleString("en-IN")} ${n === 1 ? "person" : "people"}`;

function readJson(s: string | null | undefined): Record<string, unknown> {
  try {
    const v = JSON.parse(s ?? "");
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

const FILTER_NAMES: Record<string, string> = { batch: "folder", source: "join link", loc: "location", exp: "experience", role: "target role", act: "activity", kind: "accounts" };

/** " (everyone matching: folder Wave 1)" when a bulk change reached everyone matching a filter. */
function filterNote(d: Record<string, unknown>): string {
  const f = d.filter && typeof d.filter === "object" ? (d.filter as Record<string, unknown>) : null;
  if (!f) return "";
  const parts = Object.entries(f).filter(([k, v]) => k !== "search" && typeof v === "string" && v).map(([k, v]) => `${FILTER_NAMES[k] ?? k} ${v === "-" ? "none" : v}`);
  if (f.search === true) parts.push("a search");
  return ` (everyone matching${parts.length ? `: ${parts.join(", ")}` : ""})`;
}

/** "Gave 8 Prepare runs each to 37 people" for one bulk credit change, with what limits held back. */
function bulkCreditsLine(r: LogRow): string {
  const d = readJson(r.detail);
  const runs = Number(d.runs) || 0, cv = Number(d.cv) || 0;
  const got = (d.got && typeof d.got === "object" ? d.got : {}) as Record<string, unknown>;
  const parts: string[] = [];
  if (runs) parts.push(runs > 0 ? `gave ${runs} Prepare ${runs === 1 ? "run" : "runs"} each` : `took back ${-runs} Prepare ${runs === -1 ? "run" : "runs"} each`);
  if (cv) parts.push(cv > 0 ? `gave ${cv} free CV ${cv === 1 ? "build" : "builds"} each` : `took back ${-cv} free CV ${cv === -1 ? "build" : "builds"} each`);
  const head = parts.join(" and ") || "changed credits";
  const to = runs < 0 || (!runs && cv < 0) ? "from" : "to";
  const capped = Number(got.capped) || 0;
  const note = typeof d.note === "string" && d.note ? ` ("${d.note}")` : "";
  return `${head[0].toUpperCase()}${head.slice(1)} ${to} ${people(r.amount)}${filterNote(d)}${note}${capped ? `; ${capped} got less, at a limit` : ""}`;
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
