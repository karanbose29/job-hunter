import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";
import { ACTION_KEY, inShow, SHOW_LABEL, SHOWS, showCounts, urgentLine, type Shortcut, type Show, type Suggestion } from "@/lib/assistant";
import type { NextStep } from "@/lib/next-steps";
import { undoReferralAction, undoSuggestionAction } from "@/app/dashboard/actions";
import type { AskProfile } from "@/lib/referrals";
import { AskDone, AskPreview } from "./AskPreview";
import type { RowDraft } from "@/lib/services/prep";
import { DraftPreview } from "./DraftPreview";
import { SuggestionControls } from "./SuggestionControls";

export type Tile = { label: string; count: number; href: string };

/** Shortcuts to what is worth doing next. One row that scrolls sideways on phones and wraps on wider screens. */
export function Shortcuts({ items }: { items: Shortcut[] }) {
  return (
    <nav aria-label="Shortcuts" className="-mx-4 px-4 sm:mx-0 sm:px-0 overflow-x-auto sm:overflow-visible">
      <ul className="flex sm:flex-wrap gap-2 pb-0.5">
        {items.map((s) => (
          <li key={s.label} className="shrink-0">
            <Link href={s.href} className="chip !min-h-10 !text-sm gap-1.5">{s.label}<span aria-hidden="true" className="hint">→</span></Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Four counts at the top of the dashboard, each a link to where they are. */
export function SummaryTiles({ tiles }: { tiles: Tile[] }) {
  return (
    <ul aria-label="Summary" className="grid grid-cols-2 lg:grid-cols-4 gap-2 lg:gap-3">
      {tiles.map((t) => (
        <li key={t.label}>
          <Link href={t.href} className="card block !p-3 lg:!p-4 hover:border-[var(--border-strong)] no-underline">
            <span className="block text-2xl font-bold tabular-nums">{t.count}</span>
            <span className="hint text-sm">{t.label}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** A flash from a snooze, dismissal or "done", with Undo when it can be taken back. */
function Confirm({ ok, undo, unask, back }: { ok: string; undo: string | null; unask: string | null; back: string }) {
  return (
    <div role="status" className="notice notice-ok flex flex-wrap items-center gap-x-3 gap-y-1 my-2">
      <span className="flex-1">{ok}</span>
      {undo && (
        <form action={undoSuggestionAction}>
          <input type="hidden" name="key" value={undo} />
          <input type="hidden" name="back" value={back} />
          <SubmitButton className="card-link !min-h-9 font-semibold">Undo</SubmitButton>
        </form>
      )}
      {!undo && unask && (
        <form action={undoReferralAction}>
          <input type="hidden" name="token" value={unask} />
          <input type="hidden" name="back" value={back} />
          <SubmitButton className="card-link !min-h-9 font-semibold">Undo</SubmitButton>
        </form>
      )}
    </div>
  );
}

type Step = NextStep | Suggestion;

/**
 * Needs your attention: every open suggestion and next step, most pressing first, with chips that
 * narrow it down. The chips are links, so the list works without script. One orange button: the top row's.
 */
export function AttentionList({ steps, show, ok, undo, unask = null, max, primary, drafts = {}, open = null, askProfile = null }: {
  steps: Step[]; show: Show; ok: string | null; undo: string | null; max: number;
  /** Undo for a referral row's button, already checked by the page. */
  unask?: string | null;
  /** What referral messages say about the candidate. */
  askProfile?: AskProfile | null;
  /** A row whose draft starts open (from the "Draft a follow-up" shortcut). */
  open?: string | null;
  /** Message drafts for the rows that offer one, by suggestion key. */
  drafts?: Record<string, RowDraft>;
  /** Whether the top row's button is the page's one orange button (not while the profile still needs approving). */
  primary: boolean;
}) {
  const counts = showCounts(steps);
  const back = show === "today" ? "/dashboard" : `/dashboard?show=${show}`;
  const shown = steps.filter((s) => inShow(s, show));
  const undoKey = undo && ACTION_KEY.test(undo) ? undo : null;
  return (
    <section aria-labelledby="next-h" className="card">
      <h2 id="next-h">Needs your attention</h2>
      <nav aria-label="Show" className="flex gap-1.5 overflow-x-auto mt-2.5 mb-1.5 pb-0.5">
        {SHOWS.map((v) => (
          <Link key={v} href={v === "today" ? "/dashboard#next-h" : `/dashboard?show=${v}#next-h`} className="chip shrink-0" aria-current={v === show ? "true" : undefined}>
            {SHOW_LABEL[v]}<span className="ml-1 opacity-75 tabular-nums">{counts[v]}</span>
          </Link>
        ))}
      </nav>
      {ok && <Confirm ok={ok} undo={undoKey} unask={unask} back={back} />}
      {shown.length === 0 ? <p className="hint mt-2 mb-1">Nothing here. You are up to date.</p> : (
        <ul className="divide-y divide-[var(--line)]">
          {shown.slice(0, max).map((s, n) => {
            const line = urgentLine(s);
            const own = "key" in s;
            const draft = own ? drafts[s.key] : undefined;
            // The urgent line already gives the interview time.
            const reason = own && !(s.when && s.priority === "urgent" && s.type === "interview_prep") ? s.reason : null;
            return (
              <li key={s.id} id={`row-${s.id}`} className="py-3 space-y-1 scroll-mt-20">
                {line && <p className={`text-xs font-semibold ${s.overdue ? "text-bad" : "text-accent"}`}>{line}</p>}
                <p className="font-semibold break-words">{s.what}</p>
                <p className="hint text-sm break-words">{s.about}</p>
                {reason && <p className="hint text-sm break-words">{reason}</p>}
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1.5">
                  {own && s.ask ? <AskPreview row={s.ask} rowId={s.id} profile={askProfile} label={`${s.what}, ${s.about}`} primary={n === 0 && primary} open={open === s.id} />
                    : draft && own && s.job ? <DraftPreview draft={draft} jobId={s.job.id} label={`${s.what}, ${s.about}`} primary={n === 0 && primary} open={open === s.id} /> : (
                    <Link href={s.href} className={`btn ${n === 0 && primary ? "btn-primary" : ""}`}>{s.action}<span className="sr-only">: {s.what}, {s.about}</span></Link>
                  )}
                  {own && s.ask && <AskDone row={s.ask} back={back} label={`${s.what}, ${s.about}`} />}
                  {own && <SuggestionControls s={s} back={back} />}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {shown.length > max && <p className="hint text-sm mt-2">And {shown.length - max} more on <Link href="/track" className="link">Track</Link>.</p>}
    </section>
  );
}

/** At the top of Hunt when something is due: how many, the most pressing, and a link to the dashboard. */
export function BriefingPill({ text }: { text: string }) {
  const [count, top] = text.split(" · ");
  return (
    <Link href="/dashboard" className="flex items-center gap-2.5 min-h-12 px-4 rounded-full border border-[var(--border)] bg-[var(--surface)] no-underline hover:border-[var(--border-strong)]">
      <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-[var(--brand)]" />
      <span className="flex-1 min-w-0 text-sm truncate"><strong className="font-semibold">{count}</strong>{top && <span className="hint hidden sm:inline"> · {top}</span>}</span>
      <span className="text-sm font-medium text-accent shrink-0">Dashboard</span>
    </Link>
  );
}
