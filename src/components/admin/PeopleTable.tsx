"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import { bulkBinAction, bulkCreditsAction, setBatchAction } from "@/app/admin/actions";
import { SubmitButton } from "@/components/SubmitButton";
import { BATCH_RE, BIN_MAX, bulkQuestion, TYPE_ABOVE, type PersonRow } from "@/lib/admin-people";

type Kind = "runs" | "cv" | "batch" | "bin";

/**
 * The people table on /admin, with ticks, "select all matching" and the bulk bar. Every bulk change
 * asks first, in a dialog with Cancel focused; above 50 people it also needs the number typed.
 * Move to bin is for ticked people only, at most 50, with a reason and the number always typed.
 * The page gives it a key per view and per finished change, so those start with nothing ticked.
 */
export function PeopleTable({ rows, total, back, batches }: { rows: PersonRow[]; total: number; back: string; batches: string[] }) {
  const router = useRouter();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [allMatching, setAllMatching] = useState(false);
  const [kind, setKind] = useState<Kind>("runs");
  const [amount, setAmount] = useState("5");
  const [batch, setBatch] = useState("");
  const [note, setNote] = useState("");
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState("");
  const [typed, setTyped] = useState("");
  const [tried, setTried] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const ids = useId();

  const pageAll = rows.length > 0 && rows.every((r) => picked.has(r.id));
  const count = allMatching ? total : picked.size;
  const toggle = (id: string) => {
    setAllMatching(false);
    setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  };
  const togglePage = () => {
    setAllMatching(false);
    setPicked(pageAll ? new Set() : new Set(rows.map((r) => r.id)));
  };
  const clear = () => { setPicked(new Set()); setAllMatching(false); };

  const n = Number(amount);
  const binBlocked = allMatching ? "Move to bin works on ticked people only, not everyone matching." : count > BIN_MAX ? `Move to bin takes at most ${BIN_MAX} people at a time.` : "";
  const ask = () => {
    if (kind === "bin" && binBlocked) { setProblem(binBlocked); return; }
    if (kind === "bin" && !reason.trim()) { setProblem("Give a reason, such as spam or a test account."); return; }
    if ((kind === "runs" || kind === "cv") && (!Number.isInteger(n) || n === 0 || Math.abs(n) > (kind === "runs" ? 100 : 20))) {
      setProblem(kind === "runs" ? "Enter a whole number from -100 to 100, not 0." : "Enter a whole number from -20 to 20, not 0.");
      return;
    }
    if (kind === "batch" && batch.trim() && !BATCH_RE.test(batch.trim())) {
      setProblem("Up to 40 letters, numbers, spaces, dots or dashes, starting with a letter or number.");
      return;
    }
    setProblem("");
    setTyped("");
    setTried(false);
    dialog.current?.showModal();
  };
  const mustType = kind === "bin" || count > TYPE_ABOVE;
  const typedOk = !mustType || typed.replace(/[\s,]/g, "") === String(count);

  return (
    <div className={count > 0 ? "pb-40 sm:pb-24" : ""}>
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="admin-table w-full text-sm">
          <thead>
            <tr>
              <th scope="col" className="w-10">
                <input type="checkbox" checked={pageAll} onChange={togglePage} aria-label={pageAll ? "Untick everyone on this page" : "Tick everyone on this page"} className="size-4" />
              </th>
              <th scope="col">User</th>
              <th scope="col">Folder</th>
              <th scope="col">Location · experience</th>
              <th scope="col">Target role</th>
              <th scope="col" className="text-right">Runs</th>
              <th scope="col" className="text-right">CV builds</th>
              <th scope="col">Last signed in</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} aria-selected={picked.has(r.id) || allMatching} data-open={r.open || undefined}
                onClick={(e) => { if (!(e.target as HTMLElement).closest("a,input,button,label")) router.push(r.href, { scroll: false }); }}>
                <td>
                  <input type="checkbox" checked={allMatching || picked.has(r.id)} onChange={() => toggle(r.id)} aria-label={`Tick ${r.name}`} className="size-4" />
                </td>
                <td className="min-w-48">
                  <Link href={r.href} scroll={false} className="font-medium hover:underline">{r.name}</Link>
                  {r.test && <span className="tag ml-1.5">Test</span>}
                  <span className="block truncate text-xs text-muted">{[r.email, r.signIn].filter(Boolean).join(" · ")}</span>
                </td>
                <td>{r.batch ?? <span className="text-muted">—</span>}</td>
                <td className="whitespace-nowrap">{r.place}</td>
                <td className="max-w-44 truncate">{r.role ?? <span className="text-muted">—</span>}</td>
                <td className="text-right tabular-nums whitespace-nowrap">{r.runs}{r.runsExtra && <span className="tag ml-1">+</span>}</td>
                <td className="text-right tabular-nums whitespace-nowrap">{r.cv}{r.cvExtra && <span className="tag ml-1">+</span>}</td>
                <td className="whitespace-nowrap tabular-nums">{r.seen}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {count > 0 && (
        <div role="region" aria-label="Change the people you ticked" className="bulk-bar">
          <div className="mx-auto flex max-w-6xl flex-wrap items-end gap-x-3 gap-y-2">
            <p className="text-sm" aria-live="polite">
              <strong className="tabular-nums">{count.toLocaleString("en-IN")}</strong> selected
              {pageAll && !allMatching && total > rows.length && (
                <button type="button" className="btn-link" onClick={() => setAllMatching(true)}>Select all {total.toLocaleString("en-IN")} matching</button>
              )}
              <button type="button" className="btn-link" onClick={clear}>Clear</button>
            </p>
            <span className="grid gap-1">
              <label htmlFor={`${ids}-kind`} className="hint">Change</label>
              <select id={`${ids}-kind`} className="select min-h-10" value={kind} onChange={(e) => { setKind(e.target.value as Kind); setProblem(""); }}>
                <option value="runs">Prepare runs</option>
                <option value="cv">Free CV builds</option>
                <option value="batch">Move to folder</option>
                <option value="bin">Move to bin</option>
              </select>
            </span>
            {kind === "bin" ? (
              <span className="grid min-w-0 flex-1 gap-1">
                <label htmlFor={`${ids}-reason`} className="hint">Reason (required)</label>
                <input id={`${ids}-reason`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="Spam, or a test account" className="input min-h-10" />
              </span>
            ) : kind === "batch" ? (
              <span className="grid gap-1">
                <label htmlFor={`${ids}-batch`} className="hint">Folder: pick one or type a new name (empty takes them out)</label>
                <input id={`${ids}-batch`} list={`${ids}-batches`} value={batch} onChange={(e) => setBatch(e.target.value)} maxLength={40} placeholder="Wave 1" className="input min-h-10 w-56" />
                <datalist id={`${ids}-batches`}>{batches.map((b) => <option key={b} value={b} />)}</datalist>
              </span>
            ) : (
              <>
                <span className="grid gap-1">
                  <label htmlFor={`${ids}-amount`} className="hint">Each (minus takes back)</label>
                  <input id={`${ids}-amount`} type="number" inputMode="numeric" step={1} value={amount} onChange={(e) => setAmount(e.target.value)} className="input min-h-10 w-24" />
                </span>
                <span className="grid min-w-0 flex-1 gap-1">
                  <label htmlFor={`${ids}-note`} className="hint">Note (optional)</label>
                  <input id={`${ids}-note`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="Wave 1 thank-you" className="input min-h-10" />
                </span>
              </>
            )}
            <button type="button" className="btn btn-primary min-h-10" onClick={ask}>Apply…</button>
            {kind === "bin" && binBlocked && !problem && <p className="basis-full text-sm text-bad">{binBlocked}</p>}
            {problem && <p role="alert" className="basis-full text-sm text-bad">{problem}</p>}
          </div>
        </div>
      )}

      <dialog ref={dialog} aria-labelledby={`${ids}-q`} className="admin-dialog">
        <form className="space-y-3">
          <h2 id={`${ids}-q`} className="text-base">{bulkQuestion(kind, n, batch.trim(), count)}</h2>
          {kind === "bin" && <p className="hint">They cannot sign in from then on, and each is deleted in 30 days unless you restore them from the Bin tab. You and other admins are skipped. Reason: &ldquo;{reason.trim()}&rdquo;.</p>}
          {(kind === "runs" || kind === "cv") && <p className="hint">People already at a limit get what fits: 0 to 100 extra runs, 0 to 20 extra CV builds. The change log gets one line for this.</p>}
          {allMatching && <p className="hint">This is everyone matching your filters, including people on other pages.</p>}
          <input type="hidden" name="back" value={back} />
          <input type="hidden" name="scope" value={allMatching ? "all" : "ids"} />
          <input type="hidden" name="ids" value={allMatching ? "" : [...picked].join(",")} />
          <input type="hidden" name="expect" value={count} />
          <input type="hidden" name="kind" value={kind} />
          <input type="hidden" name="amount" value={amount} />
          <input type="hidden" name="batch" value={batch.trim()} />
          <input type="hidden" name="note" value={note} />
          <input type="hidden" name="reason" value={reason.trim()} />
          {mustType && (
            <span className="grid gap-1">
              <label htmlFor={`${ids}-typed`} className="text-sm">Type <strong className="tabular-nums">{count}</strong> to confirm</label>
              <input id={`${ids}-typed`} name="typed" inputMode="numeric" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} className="input min-h-11 w-32" />
            </span>
          )}
          <span className="flex flex-wrap justify-end gap-2">
            <button type="button" className="btn" autoFocus onClick={() => dialog.current?.close()}>Cancel</button>
            {typedOk
              ? <SubmitButton formAction={kind === "bin" ? bulkBinAction : kind === "batch" ? setBatchAction : bulkCreditsAction} className={`btn ${kind === "bin" ? "btn-danger" : "btn-primary"}`}>{kind === "bin" ? "Move to bin" : "Apply"}</SubmitButton>
              : <button type="button" className={`btn ${kind === "bin" ? "btn-danger" : "btn-primary"}`} aria-disabled="true" onClick={() => setTried(true)}>{kind === "bin" ? "Move to bin" : "Apply"}</button>}
          </span>
          {mustType && !typedOk && (typed || tried) && <p role="alert" className="text-sm text-bad">{typed ? `That is not ${count}.` : `Type ${count} first.`}</p>}
        </form>
      </dialog>
    </div>
  );
}
