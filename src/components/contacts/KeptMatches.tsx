"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { countNewAction, importContactsAction } from "@/app/contacts/actions";
import { forgetFile, keepFile, readKeptFile, targetsSig, type KeptFile } from "@/lib/kept-file";
import { atTarget } from "@/lib/referrals";

const MAX_OFFER = 1000; // one import part
const people = (n: number) => `${n.toLocaleString("en-IN")} ${n === 1 ? "person" : "people"}`;

/**
 * When the candidate looks at new companies, offer the people there from the contacts file kept on
 * this device. The file stays here; only the people they import are sent.
 */
export function KeptMatches({ targets, userId }: { targets: { key: string; name: string }[]; userId: string }) {
  const router = useRouter();
  const [kept, setKept] = useState<KeptFile | null>(null);
  const [offer, setOffer] = useState<{ rows: KeptFile["rows"]; count: number; room: number; companies: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const keys = new Set(targets.map((t) => t.key));
  const sig = targetsSig(keys);

  useEffect(() => {
    let live = true;
    (async () => {
      const file = await readKeptFile(userId).catch(() => null);
      if (!live || !file || file.declinedFor === sig || keys.size === 0) return;
      const rows = file.rows.filter((r) => atTarget(r.company, keys)).slice(0, MAX_OFFER);
      if (rows.length === 0) return;
      const res = await countNewAction(rows);
      if (!live || !res.ok || res.new === 0) return;
      const fresh = res.newAt.map((i) => rows[i]).filter(Boolean);
      const names = new Map(targets.map((t) => [t.key, t.name]));
      const companies = [...new Set(fresh.map((r) => [...keys].find((k) => atTarget(r.company, new Set([k]))) ?? ""))].map((k) => names.get(k) ?? k).filter(Boolean);
      setKept(file);
      setOffer({ rows: fresh, count: res.new, room: res.room, companies });
    })();
    return () => { live = false; };
    // Run again only when the companies or the account change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, userId]);

  if (!offer || !kept) return null;
  const take = Math.min(offer.count, offer.room);
  const where = offer.companies.length <= 3 ? offer.companies.join(", ") : `${offer.companies.slice(0, 3).join(", ")} and ${offer.companies.length - 3} more`;

  async function importThem() {
    if (!offer || !kept) return;
    setBusy(true);
    setProblem(null);
    const res = await importContactsAction(kept.source, offer.rows).catch(() => ({ ok: false as const, error: "We couldn't reach Job Hunter. Try again." }));
    setBusy(false);
    if (!res.ok) { setProblem(res.error); return; }
    const r = res.result;
    const ok = [`${people(r.added)} added from the file kept on this device.`, r.noRoom > 0 && `${people(r.noRoom)} left out because your list is full.`].filter(Boolean).join(" ");
    setOffer(null);
    router.push(`/contacts?ok=${encodeURIComponent(ok)}`);
    router.refresh();
  }
  async function notNow() {
    await keepFile(userId, { ...kept!, declinedFor: sig }).catch(() => undefined);
    setOffer(null);
  }

  return (
    <section aria-labelledby="kept-h" className="card max-w-3xl space-y-2">
      <h2 id="kept-h" className="text-base">{people(offer.count)} you know at companies you are looking at</h2>
      <p className="text-sm m-0">From the {kept.source === "linkedin_csv" ? "LinkedIn" : "contacts"} file kept on this device, at {where}. They are not in your contacts yet.</p>
      {take < offer.count && <p className="notice notice-warn m-0">{take === 0 ? "Your list is full. Remove some contacts to import them." : `Your list has room for ${people(take)}.`}</p>}
      {problem && <p className="notice notice-warn m-0" role="alert">{problem}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn btn-primary" disabled={busy || take === 0} onClick={importThem}>{busy ? "Importing…" : `Import ${people(take)}`}</button>
        <button type="button" className="btn" disabled={busy} onClick={notNow}>Not now</button>
        <button type="button" className="btn-link" disabled={busy} onClick={() => { void forgetFile(userId).then(() => setOffer(null)); }}>Forget the file</button>
      </div>
    </section>
  );
}
