"use client";
import Link from "next/link";
import { useRef, useState } from "react";
import { AskDraft } from "@/components/contacts/AskDraft";
import { PathTag } from "@/components/contacts/PathTag";
import { shortDate } from "@/lib/dates";
import type { AskProfile, AskState, WarmPath } from "@/lib/referrals";

const ASK_TEXT: Record<Exclude<AskState["status"], "not_asked">, (on: string | null) => string> = {
  asked: (on) => (on ? `Asked ${shortDate(on)}` : "Asked"),
  agreed: () => "Agreed to refer",
  referred: () => "Referred you",
  declined: () => "Declined",
};
/** "Saved", "Ready" and "Applied" are the candidate's own jobs; "Fits" and "Partly fits" are matches. */
const where = (status: string) => ({ Saved: "saved", Ready: "ready to apply", Applied: "applied" } as Record<string, string>)[status] ?? "matched";
const ASK_TONE: Record<AskState["status"], string> = { asked: "tag-warn", agreed: "tag-ok", referred: "tag-ok", declined: "", not_asked: "" };

/**
 * People the candidate knows at companies they are looking at, warmest first, each with where the
 * request stands. "Draft ask" opens the request inside the card.
 */
export function WarmPaths({ items, profile, more }: {
  items: WarmPath[]; profile: AskProfile | null;
  /** How many more there are beyond these, with a link to show them all. */
  more: number;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const keyOf = (w: WarmPath) => `${w.path.key}|${w.contact.id}`;

  function show(key: string | null, from?: string) {
    setOpen(key);
    // Into the draft when it opens; back to its button when it closes.
    requestAnimationFrame(() => (key ? document.getElementById("ask-role")?.focus() : from && buttons.current.get(from)?.focus()));
  }

  return (
    <div className="space-y-2">
      <ul className="warm-list" aria-label="People you know at companies you're looking at">
        {items.map((w) => {
          const key = keyOf(w);
          const { contact: c, path: p, ask } = w;
          const first = p.roles[0];
          return (
            <li key={key} className="card warm-card">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <h3 className="mr-auto text-[15px] font-semibold"><Link href={`/contacts/${c.id}`} className="hover:underline">{c.name}</Link></h3>
                <PathTag strength={c.strength} />
              </div>
              <p className="text-sm text-secondary">{c.title ? `${c.title} at ${p.name}` : p.name}</p>
              <p className="text-sm">
                {p.roles.length === 1 ? <><span className="font-semibold">{first.title}</span>, {where(first.status)}</>
                  : <><span className="font-semibold">{p.roles.length} roles</span>: {p.roles.slice(0, 2).map((r) => r.title).join(", ")}{p.roles.length > 2 ? ` and ${p.roles.length - 2} more` : ""}</>}
                {ask && ask.status !== "not_asked" && <span className={`tag ${ASK_TONE[ask.status]} ml-2`}>{ASK_TEXT[ask.status](ask.on)}</span>}
              </p>
              {open === key ? (
                <div className="warm-draft">
                  <AskDraft contact={c} path={p} profile={profile} back="/contacts" onClose={() => show(null, key)} />
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button type="button" className="btn" ref={(el) => { if (el) buttons.current.set(key, el); else buttons.current.delete(key); }} onClick={() => show(key)}>
                    {ask?.status === "asked" ? <>Follow up<span className="sr-only"> with {c.name}</span></> : <>Draft ask<span className="sr-only"> to {c.name}</span></>}
                  </button>
                  <Link href={`/contacts?view=graph&company=${encodeURIComponent(p.key)}`} className="link text-sm">View roles<span className="sr-only"> at {p.name}</span></Link>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {more > 0 && <p className="text-sm"><Link href="/contacts?all=1" className="link">Show all {items.length + more} people</Link></p>}
    </div>
  );
}
