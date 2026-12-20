"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { followUpCard, followUpDateCard, moveCard, roundCard } from "@/app/track/actions";
import { ConfirmSubmitted } from "@/components/ConfirmBanner";
import { Icon } from "@/components/Icon";
import { addDays } from "@/lib/dates";
import { isUnnamed } from "@/lib/unnamed";

/**
 * The Track board. Cards move by drag and drop, or with each card's ⋯ menu (keyboard and touch).
 * A move shows at once, saves in the background, and can be undone; if saving fails the card
 * goes back and the error is shown. The whole board fits the screen: seven columns, or two rows on
 * a narrower one, and a long column scrolls inside itself; phones show one stage at a time.
 * Follow up holds Applied cards whose follow-up date has come: 7 days after applying or the last
 * follow-up, or the date the candidate chose. Moving a card there (drag, or the ⋯ menu, which asks
 * for a date) sets that date; moving it back to Applied puts the date 7 days out.
 */

export type Column = "saved" | "preparing" | "applied" | "followup" | "interviewing" | "offer" | "on_hold";
type Stored = Exclude<Column, "followup">;
export type CardData = {
  id: string; jobId: string; title: string; company: string; location: string | null;
  stage: Stored; column: Column;
  nextAction: string | null; nextDue: string | null; overdue: boolean;
  round: string | null; appliedAt: string | null; followedUpAt: string | null; daysSinceFollowUpClock: number | null;
  /** Applied cards: the follow-up date (YYYY-MM-DD), whether the candidate chose it, and earlier dates, newest first. */
  followUpDue: string | null; followUpChosen: boolean;
  earlierFollowUps: { shown: { due: string; status: FollowUpStatusName }[]; more: number };
  quietDays: number | null; fit: { have: number; of: number } | null; docsToReview: number; needsConfirm: boolean; confirmed: boolean;
};
type FollowUpStatusName = "upcoming" | "due" | "missed" | "followed_up" | "changed" | "moved_on";
const STATUS_TEXT: Record<FollowUpStatusName, string> = {
  upcoming: "upcoming", due: "due today", missed: "missed", followed_up: "followed up", changed: "changed", moved_on: "card moved on",
};
export type ColumnData = { column: Column; label: string; empty: string; total: number; cards: CardData[] };

type Target = Column | "closed";
const MOVE_TO: { to: Column; label: string }[] = [
  { to: "saved", label: "Saved" }, { to: "preparing", label: "Ready" }, { to: "applied", label: "Applied" }, { to: "followup", label: "Follow up…" },
  { to: "interviewing", label: "Interviewing" }, { to: "offer", label: "Offer" }, { to: "on_hold", label: "Ghosted" },
];
const fmt = (d: string) => new Date(d.length === 10 ? `${d}T12:00:00` : d).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

export function TrackBoard({ columns: fromServer, today }: { columns: ColumnData[]; today: string }) {
  const router = useRouter();
  const [columns, setColumns] = useState(fromServer);
  const [seen, setSeen] = useState(fromServer);
  if (seen !== fromServer) { setSeen(fromServer); setColumns(fromServer); } // fresh data from the server wins
  const [phoneCol, setPhoneCol] = useState<Column>(() => fromServer.find((c) => c.cards.length)?.column ?? "saved");
  const [menu, setMenu] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null);
  const [announce, setAnnounce] = useState("");
  const [dragId, setDragId] = useState<string | null>(null);
  const [overCol, setOverCol] = useState<Column | null>(null);
  const [closing, setClosing] = useState<CardData | null>(null);
  const [rounding, setRounding] = useState<CardData | null>(null);
  const [dating, setDating] = useState<CardData | null>(null);
  const focusAfter = useRef<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    if (!focusAfter.current) return;
    document.querySelector<HTMLElement>(focusAfter.current)?.focus();
    focusAfter.current = null;
  });
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  const find = (id: string) => columns.flatMap((c) => c.cards).find((c) => c.id === id);
  const label = (col: Column) => columns.find((c) => c.column === col)?.label ?? col;
  function say(text: string, undo?: () => void) {
    setAnnounce(text);
    setToast({ text, undo });
    startToastTimer();
  }
  // The message closes 7 seconds after it appears, but never while the pointer is over it or it has
  // keyboard focus; the 7 seconds start again when they leave (WCAG 2.2.1, timing adjustable).
  function startToastTimer() {
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 7000);
  }
  const holdToast = () => clearTimeout(toastTimer.current);

  // Show a card in another column straight away (top of the column).
  function place(card: CardData, to: Column | null) {
    setColumns((cols) => cols.map((c) => {
      const cards = c.cards.filter((x) => x.id !== card.id);
      const removed = cards.length !== c.cards.length;
      if (c.column === to) return { ...c, cards: [card, ...cards], total: c.total + 1 - (removed ? 1 : 0) };
      return removed ? { ...c, cards, total: c.total - 1 } : c;
    }));
  }

  async function move(card: CardData, to: Stored | "closed", outcome?: string, note?: string, isUndo = false) {
    const fromCol = card.column, fromStage = card.stage;
    const target: Column | null = to === "closed" ? null : to;
    place({ ...card, stage: to === "closed" ? card.stage : to, column: target ?? card.column }, target);
    if (target) setPhoneCol(target);
    focusAfter.current = `[data-move="${card.id}"]`;
    const res = await moveCard(card.id, to, outcome, note);
    if (!res.ok) {
      place(card, fromCol);
      say(res.error);
      return;
    }
    const where = to === "closed" ? "Closed. Find it in Closed jobs, in your account menu" : `Moved to ${label(target!)}`;
    say(isUndo ? "Move undone." : `${card.title}, ${card.company}: ${where}.`, isUndo ? undefined : () => move({ ...card, stage: to === "closed" ? fromStage : (to as Stored), column: target ?? fromCol }, fromStage, undefined, undefined, true));
    router.refresh();
  }

  async function followedUp(card: CardData) {
    place({ ...card, column: "applied", daysSinceFollowUpClock: 0, followedUpAt: new Date().toISOString() }, "applied");
    focusAfter.current = `[data-move="${card.id}"]`;
    const res = await followUpCard(card.id);
    if (!res.ok) { place(card, card.column); say(res.error); return; }
    say(`${card.title}: follow-up recorded. It shows in Follow up again if there is no reply in 7 days.`);
    router.refresh();
  }

  /**
   * Choose a card's follow-up date. Today or earlier shows it in Follow up, a later date in Applied.
   * A card from another stage moves to Applied with it. Undo puts back the stage or the date it had.
   */
  async function setDate(card: CardData, due: string, isUndo = false) {
    const target: Column = due <= today ? "followup" : "applied";
    const moved: CardData = {
      ...card, stage: "applied", column: target, followUpDue: due, followUpChosen: true,
      appliedAt: card.appliedAt ?? new Date().toISOString(), daysSinceFollowUpClock: target === "followup" ? card.daysSinceFollowUpClock ?? 0 : null,
    };
    place(moved, target);
    setPhoneCol(target);
    focusAfter.current = `[data-move="${card.id}"]`;
    const res = await followUpDateCard(card.id, due);
    if (!res.ok) { place(card, card.column); say(res.error); return; }
    const when = due === today ? "today" : due < today ? `since ${fmt(due)}` : `on ${fmt(due)}`;
    const text = isUndo ? "Change undone." : target === "followup" ? `${card.title}, ${card.company}: in Follow up, due ${when}.` : `${card.title}, ${card.company}: follow up ${when}. It shows in Follow up then.`;
    const undo = isUndo ? undefined
      : card.stage !== "applied" ? () => void move({ ...moved }, card.stage, undefined, undefined, true)
      : card.followUpDue ? () => void setDate(moved, card.followUpDue!, true) : undefined;
    say(text, undo);
    router.refresh();
  }

  function request(card: CardData, to: Target) {
    setMenu(null);
    if (to === "closed") { setClosing(card); return; }
    if (to === "followup") { setDating(card); return; }
    if (to === card.column) return;
    // Back from Follow up to Applied: not now, check again in 7 days.
    if (to === "applied" && card.stage === "applied") { void setDate(card, addDays(today, 7)); return; }
    void move(card, to);
  }

  // Drag and drop (mouse). A card dropped in Follow up is due today; its date can then be changed.
  function onDrop(col: Column) {
    const card = dragId ? find(dragId) : null;
    setDragId(null); setOverCol(null);
    if (!card || col === card.column) return;
    if (col === "followup") { void setDate(card, today); return; }
    request(card, col);
  }

  return (
    <>
      <div className="stage-pick">
        <select aria-label="Stage" className="select" value={phoneCol} onChange={(e) => setPhoneCol(e.target.value as Column)}>
          {columns.map((c) => <option key={c.column} value={c.column}>{c.label} ({c.total})</option>)}
        </select>
      </div>
      <div className="board">
        {columns.map((c) => (
          <section key={c.column} id={`col-${c.column}`} tabIndex={-1} data-col={c.column} aria-labelledby={`h-${c.column}`}
            className={`board-col ${phoneCol === c.column ? "current" : ""} ${dragId && overCol === c.column ? "drop" : ""}`}
            onDragOver={(e) => { if (dragId) { e.preventDefault(); setOverCol(c.column); } }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOverCol(null); }}
            onDrop={(e) => { e.preventDefault(); onDrop(c.column); }}>
            <h2 id={`h-${c.column}`} className="board-col-head">{c.label} <span>{c.total}</span></h2>
            <div className="board-cards">
              {c.cards.length === 0 && <p className="text-[13px] text-muted px-1.5 py-0.5">{c.empty}</p>}
              {c.cards.map((card) => (
                <article key={card.id} className={`board-card ${dragId === card.id ? "dragging" : ""}`} aria-labelledby={`t-${card.id}`}
                  draggable onDragStart={(e) => { setDragId(card.id); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", card.id); }}
                  onDragEnd={() => { setDragId(null); setOverCol(null); }}
                  // A tap or click anywhere on the card opens the job, except on its own buttons, links and menu.
                  // Keyboard users have the title link, so the card itself is not a second tab stop.
                  onClick={(e) => { if (!(e.target as HTMLElement).closest("a, button, input, select, textarea, label, summary, details, dialog, form, [role='menu']")) router.push(`/jobs/${card.jobId}`); }}>
                  <h3 id={`t-${card.id}`}><Link href={`/jobs/${card.jobId}`} draggable={false} className="hover:underline">{card.title}</Link></h3>
                  {isUnnamed(card.company) ? (
                    <Link href={`/jobs/${card.jobId}/edit`} className="card-link">Add the title and company<span className="sr-only"> for {card.title}</span></Link>
                  ) : (
                    <p className="text-[13px] text-secondary">{card.company}{card.location ? ` · ${card.location}` : ""}</p>
                  )}
                  <Details card={card} today={today} />
                  {card.nextAction && (
                    <p className={card.overdue ? "text-bad" : ""}>
                      Next: {card.nextAction}{card.nextDue ? `, ${card.overdue ? "overdue since" : "by"} ${fmt(card.nextDue)}` : ""}
                    </p>
                  )}
                  {card.followUpDue && (
                    <button type="button" className="card-link" data-date={card.id} onClick={() => setDating(card)}>Change date<span className="sr-only"> for following up on {card.title}</span></button>
                  )}
                  {card.column === "followup" && (
                    <button type="button" className="btn" onClick={() => followedUp(card)}>Followed up<span className="sr-only"> with {card.company}, {card.title}</span></button>
                  )}
                  {card.stage === "interviewing" && (
                    <button type="button" className="card-link" data-round={card.id} onClick={() => setRounding(card)}>{card.round ? "Change round" : "Add round"}<span className="sr-only"> {card.title}</span></button>
                  )}
                  {card.needsConfirm && <ConfirmSubmitted applicationId={card.id} back="/track" compact />}
                  {card.quietDays !== null && card.stage !== "on_hold" && (
                    <>
                      <p>No change for {card.quietDays} days.</p>
                      <button type="button" className="card-link" onClick={() => request(card, "on_hold")}>Move to Ghosted<span className="sr-only"> {card.title}</span></button>
                    </>
                  )}
                  <MoveMenu card={card} open={menu === card.id} onOpen={() => setMenu(menu === card.id ? null : card.id)} onClose={() => setMenu(null)} onPick={(to) => request(card, to)} />
                </article>
              ))}
              {c.total > c.cards.length && <Link href={`/track?stage=${c.column}`} className="btn w-full justify-center text-sm">See all {c.total}</Link>}
            </div>
          </section>
        ))}
      </div>
      <p className="sr-only" aria-live="polite">{announce}</p>
      {toast && (
        <div className="toast" role="status"
          onMouseEnter={holdToast} onMouseLeave={() => { if (!document.querySelector(".toast")?.contains(document.activeElement)) startToastTimer(); }}
          onFocus={holdToast} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node) && !e.currentTarget.matches(":hover")) startToastTimer(); }}>
          <span>{toast.text}</span>
          {toast.undo && <button type="button" onClick={() => { const u = toast.undo!; setToast(null); u(); }}>Undo</button>}
        </div>
      )}
      {closing && <CloseDialog card={closing} onDone={(r) => { const c = closing; setClosing(null); focusAfter.current = `[data-move="${c.id}"]`; if (r) void move(c, "closed", r.outcome, r.note); }} />}
      {dating && <FollowUpDialog card={dating} today={today} onDone={(due) => {
        const c = dating; setDating(null);
        focusAfter.current = due ? `[data-move="${c.id}"]` : c.followUpDue ? `[data-date="${c.id}"]` : `[data-move="${c.id}"]`;
        if (due) void setDate(c, due);
      }} />}
      {rounding && <RoundDialog card={rounding} onDone={async (round) => {
        const c = rounding; setRounding(null); focusAfter.current = `[data-round="${c.id}"]`;
        if (round === null) return;
        const res = await roundCard(c.id, round);
        if (!res.ok) { say(res.error); return; }
        say(round ? `Round saved: ${round}.` : "Round cleared.");
        router.refresh();
      }} />}
    </>
  );
}

/** What is known about the card, one short line each. */
function Details({ card, today }: { card: CardData; today: string }) {
  const due = card.column === "followup" && card.daysSinceFollowUpClock !== null;
  const { shown, more } = card.earlierFollowUps;
  return (
    <>
      {due && <p>{card.followedUpAt ? "Followed up" : "Applied"} {card.daysSinceFollowUpClock} days ago</p>}
      {!due && card.stage === "applied" && card.appliedAt && <p>Applied {fmt(card.appliedAt)}</p>}
      {card.followUpDue && card.column === "applied" && (
        <p data-testid="follow-up-date">Follow up by {fmt(card.followUpDue)}{card.followUpChosen ? " (your date)" : ""}</p>
      )}
      {/* Under the current date, so the card reads from now back to before. */}
      {shown.length > 0 && (
        <p data-testid="earlier-follow-ups">
          Earlier: {shown.map((d) => `${fmt(d.due)}, ${STATUS_TEXT[d.status]}`).join("; ")}
          {more > 0 && <> <Link href={`/jobs/${card.jobId}?tab=activity#follow-up-h`} className="link">and {more} more<span className="sr-only"> follow-up dates for {card.title}</span></Link></>}
        </p>
      )}
      {card.stage === "interviewing" && card.round && <p className="font-medium !text-foreground">{card.round}</p>}
      {card.confirmed && <p>Submission confirmed by you</p>}
      {card.docsToReview > 0 && <p>{card.docsToReview === 1 ? "1 document to review" : `${card.docsToReview} documents to review`}</p>}
      {card.fit && <p>Fit: {card.fit.have} of {card.fit.of} requirements</p>}
      {card.column === "followup" && card.followUpDue && (
        <p className="tag tag-warn card-due" data-testid="follow-up-date">
          <Icon name="clock" size={13} />{card.followUpDue < today ? `Overdue since ${fmt(card.followUpDue)}` : "Follow-up due today"}
        </p>
      )}
    </>
  );
}

function MoveMenu({ card, open, onOpen, onClose, onPick }: {
  card: CardData; open: boolean; onOpen: () => void; onClose: () => void; onPick: (to: Target) => void;
}) {
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  // Placed against the window, not the card: a column clips what hangs out of it.
  useLayoutEffect(() => {
    if (!open || !pop.current || !btn.current) return;
    const b = btn.current.getBoundingClientRect(), m = pop.current;
    m.style.left = `${Math.max(8, Math.min(b.right - m.offsetWidth, window.innerWidth - m.offsetWidth - 8))}px`;
    m.style.top = `${Math.max(8, Math.min(b.bottom + 4, window.innerHeight - m.offsetHeight - 8))}px`;
  }, [open]);
  useEffect(() => {
    if (!open) return;
    pop.current?.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')?.focus({ preventScroll: true });
    const moved = (e: Event) => { if (!pop.current?.contains(e.target as Node)) onClose(); }; // the card has moved from under it
    const away = (e: PointerEvent) => { if (!pop.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) onClose(); };
    document.addEventListener("pointerdown", away);
    document.addEventListener("scroll", moved, true);
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("scroll", moved, true);
      window.removeEventListener("resize", onClose);
    };
  }, [open, onClose]);
  function onKey(e: React.KeyboardEvent) {
    const list = [...(pop.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const i = list.indexOf(document.activeElement as HTMLElement);
    const go = (n: number) => { e.preventDefault(); list[(n + list.length) % list.length]?.focus(); };
    if (e.key === "ArrowDown") go(i + 1);
    else if (e.key === "ArrowUp") go(i - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(list.length - 1);
    else if (e.key === "Escape") { e.preventDefault(); onClose(); btn.current?.focus(); }
    else if (e.key === "Tab") onClose();
  }
  return (
    <div className="card-menu">
      <button ref={btn} type="button" data-move={card.id} aria-haspopup="menu" aria-expanded={open}
        aria-label={`Move ${card.title}, ${card.company}`} onClick={onOpen}
        className="grid place-items-center rounded-md text-muted hover:bg-soft hover:text-foreground cursor-pointer">
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
      </button>
      {open && (
        <div ref={pop} role="menu" aria-label={`Move ${card.title}`} className="pop-menu" onKeyDown={onKey}>
          <p className="text-xs text-muted px-2.5 pt-1.5 pb-1 m-0">Move to</p>
          {MOVE_TO.map((m) => {
            const here = m.to === card.column;
            return (
              <button key={m.to} type="button" role="menuitem" data-col={m.to} aria-disabled={here || undefined}
                onClick={() => { if (!here) onPick(m.to); }}>
                {m.label}{here ? " (here)" : ""}
              </button>
            );
          })}
          <div role="separator" className="h-px bg-[var(--line)] my-1.5 mx-1" />
          <button type="button" role="menuitem" onClick={() => onPick("closed")}>Close…</button>
        </div>
      )}
    </div>
  );
}

function CloseDialog({ card, onDone }: { card: CardData; onDone: (r: { outcome: string; note: string } | null) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} className="sheet-dialog" aria-labelledby="close-title" onClose={() => onDone(null)}>
      <form onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        onDone({ outcome: String(fd.get("outcome")), note: String(fd.get("note") ?? "") });
      }}>
        <h2 id="close-title" className="text-[17px] font-semibold mb-1">Close this application</h2>
        <p className="hint mb-3">{card.title}, {card.company}</p>
        <fieldset className="grid gap-2">
          <legend className="label">How did it end?</legend>
          <label className="choice"><input type="radio" name="outcome" value="accepted" required /><span>Offer accepted</span></label>
          <label className="choice"><input type="radio" name="outcome" value="rejected" /><span>Rejected</span></label>
          <label className="choice"><input type="radio" name="outcome" value="withdrawn" /><span>I withdrew</span></label>
          <label className="choice"><input type="radio" name="outcome" value="ghosted" aria-describedby="ghosted-hint" /><span>Ghosted permanently</span></label>
          <p id="ghosted-hint" className="hint">For an employer that never replied. Still hoping to hear back? Move the card to Ghosted instead, which keeps it on the board.</p>
        </fieldset>
        <div className="mt-3">
          <label htmlFor="close-note" className="label">Note (optional)</label>
          <input id="close-note" name="note" className="input" maxLength={200} placeholder="e.g. Went with an internal candidate" />
        </div>
        <div className="flex gap-2 mt-4">
          <button className="btn btn-primary">Close application</button>
          <button type="button" className="btn" onClick={() => ref.current?.close()}>Cancel</button>
        </div>
      </form>
    </dialog>
  );
}

/** Quick choices for a follow-up date, in days from today. */
const QUICK = [{ days: 0, label: "Today" }, { days: 1, label: "Tomorrow" }, { days: 3, label: "In 3 days" }, { days: 7, label: "In a week" }, { days: 14, label: "In 2 weeks" }];

function FollowUpDialog({ card, today, onDone }: { card: CardData; today: string; onDone: (due: string | null) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const sent = useRef(false);
  const [pick, setPick] = useState(card.followUpDue && card.followUpDue >= today ? "other" : "0");
  const [other, setOther] = useState(card.followUpDue && card.followUpDue >= today ? card.followUpDue : "");
  const [error, setError] = useState("");
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} className="sheet-dialog" aria-labelledby="fu-title" onClose={() => { if (!sent.current) onDone(null); }}>
      <form noValidate onSubmit={(e) => {
        e.preventDefault();
        const due = pick === "other" ? other : addDays(today, Number(pick));
        if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) { setError("Pick a date."); return; }
        if (due < today) { setError("Pick today or a later date."); return; }
        if (due > addDays(today, 365)) { setError("Pick a date within a year."); return; }
        sent.current = true; onDone(due); ref.current?.close();
      }}>
        <h2 id="fu-title" className="text-[17px] font-semibold mb-1">When will you follow up?</h2>
        <p className="hint mb-3">{card.title}, {card.company}{card.stage !== "applied" ? ". This also moves it to Applied." : ""}</p>
        <fieldset className="grid gap-2">
          <legend className="label">Follow-up date</legend>
          {QUICK.map((q) => (
            <label key={q.days} className="choice">
              <input type="radio" name="when" value={String(q.days)} checked={pick === String(q.days)} onChange={() => { setPick(String(q.days)); setError(""); }} />
              <span>{q.label}<span className="hint">, {fmt(addDays(today, q.days))}</span></span>
            </label>
          ))}
          <label className="choice">
            <input type="radio" name="when" value="other" checked={pick === "other"} onChange={() => setPick("other")} />
            <span>Another date</span>
          </label>
        </fieldset>
        {pick === "other" && (
          <div className="mt-2">
            <label htmlFor="fu-date" className="label">Date</label>
            <input id="fu-date" type="date" className="input" min={today} max={addDays(today, 365)} value={other}
              aria-invalid={!!error || undefined} aria-describedby={error ? "fu-err" : undefined}
              onChange={(e) => { setOther(e.target.value); setError(""); }} />
          </div>
        )}
        {error && <p id="fu-err" role="alert" className="text-bad text-sm mt-2">{error}</p>}
        <div className="flex gap-2 mt-4">
          <button className="btn btn-primary">Save date</button>
          <button type="button" className="btn" onClick={() => ref.current?.close()}>Cancel</button>
        </div>
      </form>
    </dialog>
  );
}

function RoundDialog({ card, onDone }: { card: CardData; onDone: (round: string | null) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const sent = useRef(false);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} className="sheet-dialog" aria-labelledby="round-title" onClose={() => { if (!sent.current) onDone(null); }}>
      <form onSubmit={(e) => { e.preventDefault(); sent.current = true; onDone(String(new FormData(e.currentTarget).get("round") ?? "").trim()); }}>
        <h2 id="round-title" className="text-[17px] font-semibold mb-3">Interview round</h2>
        <label htmlFor="round-in" className="label">Current round for {card.company}</label>
        <input id="round-in" name="round" className="input" maxLength={40} defaultValue={card.round ?? ""} placeholder="e.g. Round 2: CEO" aria-describedby="round-hint" />
        <p id="round-hint" className="hint mt-1">Leave empty to clear it.</p>
        <div className="flex gap-2 mt-4">
          <button className="btn btn-primary">Save</button>
          <button type="button" className="btn" onClick={() => ref.current?.close()}>Cancel</button>
        </div>
      </form>
    </dialog>
  );
}
