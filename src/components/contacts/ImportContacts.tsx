"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { importContactsAction } from "@/app/contacts/actions";
import { forgetFile, keepFile, readKeptFile, type KeptFile } from "@/lib/kept-file";
import { atTarget, ImportFileError, parseContactsFile, settleInferred, SOURCE_LABEL, type ParsedFile } from "@/lib/referrals";

const MAX_MB = 20, MAX_PEOPLE = 20_000, PART = 1000;
const people = (n: number) => `${n.toLocaleString("en-IN")} ${n === 1 ? "person" : "people"}`;

/** Read a contacts file in the browser, show what is in it, and import only the people chosen. */
export function ImportContacts({ targets, userId, total, max }: { targets: { key: string; name: string }[]; userId: string; total: number; max: number }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<ParsedFile | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<number | null>(null); // people sent so far, while importing
  const [reading, setReading] = useState<string | null>(null); // the name of the file being read
  const [over, setOver] = useState(false); // a file is being dragged over the box
  const [keep, setKeep] = useState(true); // keep the file on this device, to find people when the search changes
  const [kept, setKept] = useState<KeptFile | null>(null);
  useEffect(() => { readKeptFile(userId).then(setKept, () => setKept(null)); }, [userId]);
  const room = Math.max(0, max - total);

  const keys = new Set(targets.map((t) => t.key));
  // Only people at companies the candidate looks at; the others with a company stay in the file kept
  // on this device and are offered when their companies come up. A LinkedIn export without its
  // company columns cannot be matched, so all of it comes in, for companies to be set by hand.
  const chosen = file ? (file.noCompanyColumn ? file.rows : file.rows.filter((r) => atTarget(r.company, keys))) : [];
  const withCompany = file ? file.rows.filter((r) => r.company).length : 0;

  async function read(f: File | undefined) {
    setFile(null);
    setProblem(null);
    if (!f) return;
    if (f.size > MAX_MB * 1024 * 1024) { setProblem(`That file is over ${MAX_MB} MB. If it has photos in it, export it without them.`); return; }
    // A folder named like a zip (the Mac unzips "….zip" into a folder of that name) arrives as an empty file.
    if (f.size === 0) { setProblem(`"${f.name}" is empty, or it is a folder. Open the folder and choose the connections file inside it.`); return; }
    setReading(f.name);
    try {
      const parsed = parseContactsFile(f.name, await f.text());
      if (parsed.rows.length > MAX_PEOPLE) { setProblem(`That file has ${people(parsed.rows.length)}. The most we can read is ${MAX_PEOPLE.toLocaleString("en-IN")}.`); return; }
      const rows = settleInferred(parsed.rows, targets);
      setFile({ ...parsed, rows });
    } catch (e) {
      setProblem(e instanceof ImportFileError ? e.message : `We couldn't read "${f.name}". If it is a folder, open it and choose the connections file inside. Otherwise choose it again, or export it again.`);
    } finally {
      setReading(null);
    }
  }

  async function save() {
    if (!file) return;
    const rows = chosen.slice(0, room);
    const sum = { added: 0, filled: 0, unchanged: 0, noRoom: 0 };
    setProblem(null);
    for (let i = 0; i < rows.length; i += PART) {
      setDone(i);
      const part = rows.slice(i, i + PART).map(({ name, company, title, email, profile_url }) => ({ name, company, title, email, profile_url }));
      const res = await importContactsAction(file.source, part).catch(() => ({ ok: false as const, error: "We couldn't reach Job Hunter. Try again; people already imported are not added twice." }));
      if (!res.ok) { setProblem(res.error); setDone(null); return; }
      for (const k of ["added", "filled", "unchanged", "noRoom"] as const) sum[k] += res.result[k];
    }
    const ok = [`${people(sum.added)} added.`, sum.filled > 0 && `${people(sum.filled)} updated.`, sum.unchanged > 0 && `${people(sum.unchanged)} already there.`, sum.noRoom > 0 && `${people(sum.noRoom)} left out because your list is full.`].filter(Boolean).join(" ");
    const untagged = file.noCompanyColumn;
    await keepIfAsked();
    router.push(`/contacts?${untagged ? "view=table&company=none&" : ""}ok=${encodeURIComponent(ok)}`);
    router.refresh();
  }

  /** Keep the people with a company on this device, if the candidate left the box ticked. */
  async function keepIfAsked() {
    if (!file || !keep || withCompany === 0) return;
    const strip = ({ name, company, title, email, profile_url }: ParsedFile["rows"][number]) => ({ name, company, title, email, profile_url });
    await keepFile(userId, { source: file.source, savedAt: new Date().toISOString(), rows: file.rows.filter((r) => r.company).map(strip) }).catch(() => undefined);
  }
  async function keepOnly() {
    await keepIfAsked();
    setFile(null);
    setKept(await readKeptFile(userId).catch(() => null));
    router.push(`/contacts?import=1&ok=${encodeURIComponent("Kept on this device. When you save a job or get matches at their companies, we offer these people on Referrals.")}`);
    router.refresh();
  }

  const busy = done !== null;
  return (
    <section aria-labelledby="import-h" className={`card space-y-3 ${over ? "outline-2 outline-dashed outline-[var(--accent)]" : ""}`}
      onDragOver={(e) => { if (!busy && e.dataTransfer.types.includes("Files")) { e.preventDefault(); setOver(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }}
      onDrop={(e) => { e.preventDefault(); setOver(false); if (!busy) void read(e.dataTransfer.files[0]); }}>
      <h2 id="import-h">Import contacts</h2>
      {kept && !file && (
        <p className="text-sm m-0 flex flex-wrap items-center gap-x-2" role="status">
          Kept on this device: your {SOURCE_LABEL[kept.source]} file, {people(kept.rows.length)} with a company, from {new Date(kept.savedAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}.
          <button type="button" className="btn-link p-0" onClick={() => { void forgetFile(userId).then(() => setKept(null)); }}>Forget it</button>
        </p>
      )}
      <p className="text-sm">Choose LinkedIn&apos;s connections file (Connections.csv or LinkedIn_Connections.csv), a Google Contacts CSV, or a .vcf file from your phone. The file is read in your browser. We save only names, companies, job titles, email addresses and LinkedIn links, for the people you choose. We never contact them.</p>
      <details className="text-sm">
        <summary className="cursor-pointer font-medium">How to get the file</summary>
        <ul className="list-disc pl-5 mt-2 space-y-1">
          <li><strong>LinkedIn:</strong> Settings, Data privacy, Get a copy of your data, then choose Connections. LinkedIn emails you a link, usually within minutes. Open the zip, or the folder your computer unzips it into, and choose Connections.csv (newer exports call it LinkedIn_Connections.csv).</li>
          <li><strong>Google Contacts:</strong> on contacts.google.com, Export, then Google CSV or vCard.</li>
          <li><strong>iPhone:</strong> in Contacts, open Lists, hold a list, then Export.</li>
        </ul>
      </details>
      <div className="flex flex-wrap items-center gap-3">
        {/* A label opens the file picker by itself, with no script needed. */}
        <label className={`${file ? "btn" : "btn btn-primary"} cursor-pointer has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 ${busy || reading ? "pointer-events-none opacity-60" : ""}`}>
          <input ref={input} type="file" accept=".csv,.vcf,text/csv,text/vcard,text/x-vcard" className="sr-only" disabled={busy || !!reading}
            onChange={(e) => { const f = e.currentTarget.files?.[0]; void read(f); e.currentTarget.value = ""; }} />
          <span aria-hidden="true">{file ? "Choose a different file" : "Choose a file"}</span>
          <span className="sr-only">Contacts file</span>
        </label>
        <span className="hint hidden sm:inline">or drop it here</span>
        <span aria-live="polite">{reading ? <>Reading {reading}…</> : file && <><strong>{SOURCE_LABEL[file.source]}</strong>: {people(file.rows.length)}</>}</span>
      </div>
      {problem && <p className="notice notice-warn" role="alert">{problem}</p>}
      {file && (
        <>
          {file.noCompanyColumn && <p className="notice notice-warn">LinkedIn left companies out of this file. Import it, then set companies for the people who matter: you can do several at once. An older export you still have will fill them in too.</p>}
          {!file.noCompanyColumn && (
            <p className="m-0">{chosen.length === 0
              ? "None of them work at companies you are looking at yet."
              : <><strong>{people(chosen.length)}</strong> {chosen.length === 1 ? "works" : "work"} at companies you are looking at.</>}</p>
          )}
          {chosen.length > room && (
            <p className="notice notice-warn m-0">{room === 0
              ? `Your list is full: you can keep ${max.toLocaleString("en-IN")} contacts. Remove some before importing more.`
              : `You can keep ${max.toLocaleString("en-IN")} contacts, so ${people(room)} will be imported.`}</p>
          )}
          {withCompany > 0 && (
            <label className="flex items-start gap-2 text-xs text-muted">
              <input type="checkbox" className="mt-0.5" checked={keep} onChange={(e) => setKeep(e.target.checked)} disabled={busy} />
              <span>Remember my other contacts on this device, to suggest them when I look at their companies. Never uploaded.</span>
            </label>
          )}
          <div className="flex flex-wrap items-center gap-3">
            {chosen.length > 0
              ? <button type="button" className="btn btn-primary" disabled={busy || room === 0} onClick={save}>{busy ? "Importing…" : chosen.length > room ? `Import ${room.toLocaleString("en-IN")} of ${people(chosen.length)}` : `Import ${people(chosen.length)}`}</button>
              : keep && withCompany > 0 && <button type="button" className="btn btn-primary" onClick={keepOnly}>Keep for later</button>}
            <span className="hint" aria-live="polite">{busy && chosen.length > PART ? `${done.toLocaleString("en-IN")} of ${chosen.length.toLocaleString("en-IN")}` : ""}</span>
          </div>
        </>
      )}
    </section>
  );
}
