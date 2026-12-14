import Link from "next/link";
import { companyKey, employerKey, knownThere, type GraphContact } from "@/lib/referrals";

/** Beside a job: who the candidate knows at the company, opening them on Contacts. Nothing when they know no one. */
export function ReferralBadge({ company, known, onGraph = true }: {
  company: string;
  /** From contactsAt(). */
  known: ReadonlyMap<string, GraphContact[]>;
  /** False when the referral network leaves this job out, as once interviews start: the link then searches the list. */
  onGraph?: boolean;
}) {
  const key = employerKey(companyKey(company));
  const people = known.get(key) ?? [];
  const says = knownThere(company, people);
  if (!says) return null;
  return (
    <p>
      <Link href={`/contacts?${new URLSearchParams(onGraph ? { view: "graph", company: key } : { view: "table", q: people[0].company.slice(0, 80) })}`} className="tag tag-ok inline-block max-w-full truncate hover:underline">{says}</Link>
    </p>
  );
}
