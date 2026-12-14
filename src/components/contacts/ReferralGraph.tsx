"use client";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useDeferredValue, useMemo, useRef, useState } from "react";
import { AskDraft } from "@/components/contacts/AskDraft";
import type { Selection } from "@/components/contacts/GraphCanvas";
import { PathTag } from "@/components/contacts/PathTag";
import { PATH_LABEL, STRENGTH_LABEL, STRENGTHS, type AskProfile, type CompanyPath, type GraphContact } from "@/lib/referrals";

// Drawn only in the browser: the layout depends on the space there is.
const GraphCanvas = dynamic(() => import("@/components/contacts/GraphCanvas"), { ssr: false, loading: () => <div className="graph" aria-hidden="true" /> });

const LIST_SHOWN = 60, ROLES_SHOWN = 8;
const roles = (n: number) => `${n} ${n === 1 ? "role" : "roles"}`;

/** The graph, a filter, and the panel beside it: every company to start with, then the one or the person chosen. */
export function ReferralGraph({ paths, profile, initial = "" }: {
  paths: CompanyPath[]; profile: AskProfile | null;
  /** The key of a company to open first. */
  initial?: string;
}) {
  const known = useMemo(() => paths.filter((p) => p.best !== null), [paths]);
  const [q, setQ] = useState("");
  const [all, setAll] = useState(known.length === 0);
  const [selected, setSelected] = useState<Selection>(() => {
    const open = paths.find((p) => p.key === initial);
    return open ? { kind: "company", key: open.key } : null;
  });
  const [asking, setAsking] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);

  const term = useDeferredValue(q).trim().toLowerCase();
  const visible = useMemo(() => {
    const found = term ? paths.filter((p) => p.name.toLowerCase().includes(term) || p.contacts.some((c) => c.name.toLowerCase().includes(term))) : paths;
    return all ? found : found.filter((p) => p.best !== null);
  }, [paths, term, all]);

  const path = selected && paths.find((p) => (selected.kind === "company" ? p.key === selected.key : p.contacts.some((c) => c.id === selected.id)));
  const person = selected?.kind === "contact" ? path?.contacts.find((c) => c.id === selected.id) : undefined;

  function choose(next: Selection, ask = false) {
    setSelected(next);
    setAsking(ask);
    // To the panel's heading: read out by screen readers, and on a phone the panel is under the graph.
    if (next) requestAnimationFrame(() => heading.current?.focus({ preventScroll: window.matchMedia("(min-width: 1000px)").matches }));
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
        <div className="w-full sm:w-72">
          <label htmlFor="graph-q" className="label">Filter by company or person</label>
          <input id="graph-q" type="search" className="input" value={q} maxLength={80} onChange={(e) => setQ(e.target.value)} />
        </div>
        <label className="flex items-center gap-2 text-sm min-h-10">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Include companies where I know no one
        </label>
      </div>
      <div className="graph-page">
        <div className="space-y-2 min-w-0">
          {visible.length > 0 ? <GraphCanvas paths={visible} selected={selected} onSelect={choose} />
            : <div className="graph grid place-items-center p-6"><p className="hint">{term ? "No company or person matches." : "You know no one yet at the companies you are looking at."}</p></div>}
          <ul className="graph-key" aria-label="What the shapes mean">
            {STRENGTHS.map((s) => <li key={s}><i className={`graph-dot graph-s${s}`} aria-hidden="true" />{PATH_LABEL[s]}</li>)}
            <li><i className="graph-square" aria-hidden="true" />Company, with its number of roles</li>
          </ul>
        </div>

        <div className="card graph-panel space-y-4">
          {!path ? (
            <>
              <h2 ref={heading} tabIndex={-1}>{all ? "Companies" : "Ways in"}</h2>
              <ul className="divide-y divide-border">
                {visible.slice(0, LIST_SHOWN).map((p) => (
                  <li key={p.key}>
                    <button type="button" className="graph-row" onClick={() => choose({ kind: "company", key: p.key })}>
                      <span className="font-medium min-w-0">{p.name}</span><PathTag strength={p.best} />
                      <span className="hint">{roles(p.roles.length)}{p.contacts.length > 0 && ` · ${p.contacts.slice(0, 2).map((c) => c.name).join(", ")}${p.contacts.length > 2 ? ` and ${p.contacts.length - 2} more` : ""}`}</span>
                    </button>
                  </li>
                ))}
              </ul>
              {visible.length > LIST_SHOWN && <p className="hint">And {visible.length - LIST_SHOWN} more. Filter to find one.</p>}
            </>
          ) : (
            <>
              <button type="button" className="btn btn-link" onClick={() => choose(person && selected?.kind === "contact" ? { kind: "company", key: path.key } : null)}>← {person ? path.name : all ? "All companies" : "All ways in"}</button>
              <div className="space-y-1">
                <h2 ref={heading} tabIndex={-1}>{person?.name ?? path.name}</h2>
                {person ? <Person c={person} /> : <p><PathTag strength={path.best} /></p>}
              </div>
              {person && (asking
                ? <AskDraft key={person.id} contact={person} path={path} profile={profile} back={`/contacts?view=graph&company=${encodeURIComponent(path.key)}`} />
                : <button type="button" className="btn btn-primary" onClick={() => setAsking(true)}>Draft warm referral ask</button>)}
              {!person && path.contacts.length > 0 && (
                <>
                  <button type="button" className="btn btn-primary" onClick={() => choose({ kind: "contact", id: path.contacts[0].id }, true)}>Draft warm referral ask</button>
                  <section aria-labelledby="people-there">
                    <h3 id="people-there" className="font-semibold">People you know there</h3>
                    <ul className="divide-y divide-border">
                      {path.contacts.map((c) => (
                        <li key={c.id}>
                          <button type="button" className="graph-row" onClick={() => choose({ kind: "contact", id: c.id })}>
                            <span className="font-medium min-w-0">{c.name}</span><PathTag strength={c.strength} />
                            {c.title && <span className="hint">{c.title}</span>}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                </>
              )}
              {!person && path.contacts.length === 0 && <p className="hint">You know no one here yet. If you do, set the company on their contact and they will show up here.</p>}
              <section aria-labelledby="roles-there" className="space-y-1">
                <h3 id="roles-there" className="font-semibold">Roles you are looking at{person && ` at ${path.name}`}</h3>
                <ul className="divide-y divide-border">
                  {path.roles.slice(0, ROLES_SHOWN).map((r, i) => (
                    <li key={i} className="py-2">
                      {r.jobId ? <Link href={`/jobs/${r.jobId}`} className="link">{r.title}</Link>
                        : r.url ? <a href={r.url} target="_blank" rel="noopener noreferrer nofollow" className="link">{r.title} ↗</a> : r.title}
                      <p className="hint">{[r.status, r.location, r.roleId && `Job ID ${r.roleId}`].filter(Boolean).join(" · ")}</p>
                    </li>
                  ))}
                </ul>
                {path.roles.length > ROLES_SHOWN && <p className="hint">And {path.roles.length - ROLES_SHOWN} more on Jobs.</p>}
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Person({ c }: { c: GraphContact }) {
  return (
    <>
      <p className="flex flex-wrap items-center gap-2"><PathTag strength={c.strength} /><span className="hint">{STRENGTH_LABEL[c.strength]}</span></p>
      <p className="text-sm">{[c.title, c.company].filter(Boolean).join(", ")}</p>
      {c.how_we_know && <p className="text-sm">{c.how_we_know}</p>}
      <p className="text-sm"><Link href={`/contacts/${c.id}`} className="link">Edit how you know them</Link></p>
    </>
  );
}
