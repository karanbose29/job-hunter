"use client";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { importContactsAction } from "@/app/contacts/actions";
import { atTarget, ImportFileError, parseContactsFile, settleInferred, SOURCE_LABEL, type ParsedFile } from "@/lib/referrals";

const MAX_MB = 20, MAX_PEOPLE = 20_000, PART = 1000;
type Which = "all" | "company" | "matched";
const people = (n: number) => `${n.toLocaleString("en-IN")} ${n === 1 ? "person" : "people"}`;

/** Read a contacts file in the browser, show what is in it, and import only the people chosen. */
export function ImportContacts({ targets }: { targets: { key: string; name: string }[] }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<ParsedFile | null>(null);
  const [which, setWhich] = useState<Which>("all");
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<number | null>(null); // people sent so far, while importing

  const keys = new Set(targets.map((t) => t.key));
  const choices = file ? {
    all: file.rows, company: file.rows.filter((r) => r.company), matched: file.rows.filter((r) => atTarget(r.company, keys)),
  } satisfies Record<Which, ParsedFile["rows"]> : null;

  async function read(f: File | undefined) {
    setFile(null);
    setProblem(null);
    if (!f) return;
    if (f.size > MAX_MB * 1024 * 1024) { setProblem(`That file is over ${MAX_MB} MB. If it has photos in it, export it without them.`); return; }
    try {
      const parsed = parseContactsFile(f.name, await f.text());
      if (parsed.rows.length > MAX_PEOPLE) { setProblem(`That file has ${people(parsed.rows.length)}. The most we can read is ${MAX_PEOPLE.toLocaleString("en-IN")}.`); return; }
      const rows = settleInferred(parsed.rows, targets);
      setFile({ ...parsed, rows });
      // An address book is mostly people with no company, who cannot refer anyone.
      setWhich(parsed.source === "linkedin_csv" || !rows.some((r) => r.company) ? "all" : "company");
    } catch (e) {
      setProblem(e instanceof ImportFileError ? e.message : "We couldn't read that file. Choose it again, or export it again.");
    }
  }

  async function save() {
    if (!file || !choices) return;
    // People at matched companies first, so they are in if the list fills up.
    const rows = [...choices[which]].sort((a, b) => Number(atTarget(b.company, keys)) - Number(atTarget(a.company, keys)));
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
    const untagged = which !== "company" && which !== "matched" && file.noCompanyColumn;
    router.push(`/contacts?${untagged ? "view=table&company=none&" : ""}ok=${encodeURIComponent(ok)}`);
    router.refresh();
  }

  const busy = done !== null;
  return (
    <section aria-labelledby="import-h" className="card space-y-3">
      <h2 id="import-h">Import contacts</h2>
      <p className="text-sm">Choose LinkedIn&apos;s Connections.csv, a Google Contacts CSV, or a .vcf file from your phone. The file is read in your browser. We save only names, companies, job titles, email addresses and LinkedIn links, for the people you choose. We never contact them.</p>
      <details className="text-sm">
        <summary className="cursor-pointer font-medium">How to get the file</summary>
        <ul className="list-disc pl-5 mt-2 space-y-1">
          <li><strong>LinkedIn:</strong> Settings, Data privacy, Get a copy of your data, then choose Connections. LinkedIn emails you a link, usually within minutes. Open the zip and choose Connections.csv.</li>
          <li><strong>Google Contacts:</strong> on contacts.google.com, Export, then Google CSV or vCard.</li>
          <li><strong>iPhone:</strong> in Contacts, open Lists, hold a list, then Export.</li>
        </ul>
      </details>
      <div className="flex flex-wrap items-center gap-3">
        <input ref={input} type="file" accept=".csv,.vcf,.zip,text/csv,text/vcard,text/x-vcard" aria-label="Contacts file" className="sr-only" onChange={(e) => { const f = e.currentTarget.files?.[0]; void read(f); e.currentTarget.value = ""; }} />
        <button type="button" className={file ? "btn" : "btn btn-primary"} disabled={busy} onClick={() => input.current?.click()}>{file ? "Choose a different file" : "Choose a file"}</button>
        {file && <span aria-live="polite"><strong>{SOURCE_LABEL[file.source]}</strong>: {people(file.rows.length)}</span>}
      </div>
      {problem && <p className="notice notice-warn" role="alert">{problem}</p>}
      {file && choices && (
        <>
          {file.noCompanyColumn && <p className="notice notice-warn">LinkedIn left companies out of this file. Import it, then set companies for the people who matter: you can do several at once. An older export you still have will fill them in too.</p>}
          <fieldset className="space-y-2" disabled={busy}>
            <legend className="label">Who to import</legend>
            {([["all", "Everyone"], ["company", "Only people with a company"], ["matched", "Only people at companies you are looking at now"]] as const).map(([v, label]) => (choices[v].length > 0 && (v === "all" || choices[v].length < file.rows.length)) && (
              <label key={v} className="choice"><input type="radio" name="which" checked={which === v} onChange={() => setWhich(v)} /><span>{label} <span className="hint">({choices[v].length.toLocaleString("en-IN")})</span></span></label>
            ))}
          </fieldset>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>{busy ? "Importing…" : `Import ${people(choices[which].length)}`}</button>
            <span className="hint" aria-live="polite">{busy && choices[which].length > PART ? `${done.toLocaleString("en-IN")} of ${choices[which].length.toLocaleString("en-IN")}` : ""}</span>
          </div>
        </>
      )}
    </section>
  );
}
