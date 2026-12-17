"use client";

import { useState } from "react";
import { invitees, MAX_CSV_BYTES, parseCsv, type CsvInvitees } from "@/lib/invites-csv";
import { MAX_EMAILS } from "@/lib/invites";

/**
 * "Choose a CSV file" on /admin → Invites. Reads the file in the browser, puts up to 100 addresses
 * into the email box (a larger file is sent 100 at a time) and their first names into a hidden field.
 */
export function InviteCsv({ boxId }: { boxId: string }) {
  const [found, setFound] = useState<CsvInvitees | null>(null);
  const [batch, setBatch] = useState(0);
  const [error, setError] = useState("");

  function fill(f: CsvInvitees, b: number) {
    const part = f.people.slice(b * MAX_EMAILS, (b + 1) * MAX_EMAILS);
    const box = document.getElementById(boxId) as HTMLTextAreaElement | null;
    if (box) box.value = part.map((p) => p.email).join("\n");
    setBatch(b);
  }

  async function read(file: File | undefined) {
    setError("");
    setFound(null);
    if (!file) return;
    if (file.size > MAX_CSV_BYTES) return setError("That file is over 2 MB. Keep only the email and name columns, or split it.");
    const result = invitees(parseCsv(await file.text()));
    if (!result || result.people.length === 0) return setError("No email addresses found in that file. Save it as CSV with a column of email addresses.");
    setFound(result);
    fill(result, 0);
  }

  const batches = found ? Math.ceil(found.people.length / MAX_EMAILS) : 0;
  const part = found ? found.people.slice(batch * MAX_EMAILS, (batch + 1) * MAX_EMAILS) : [];
  const named = part.filter((p) => p.firstName);
  const names = Object.fromEntries(named.map((p) => [p.email, p.firstName]));

  return (
    <div className="grid gap-2">
      <span className="grid gap-1">
        <label htmlFor="inv-csv" className="hint">Or choose a CSV file (Google Sheets, Excel, Google Contacts or LinkedIn export). It is read on this device.</label>
        <input id="inv-csv" type="file" accept=".csv,text/csv,text/plain" onChange={(e) => read(e.target.files?.[0])} className="text-sm" />
      </span>
      <input type="hidden" name="names" value={JSON.stringify(names)} />
      {error && <p className="notice notice-warn" role="alert">{error}</p>}
      {found && (
        <div className="hint space-y-1" role="status">
          <p>
            Found {found.people.length} email {found.people.length === 1 ? "address" : "addresses"}
            {found.skipped ? `, and skipped ${found.skipped} that ${found.skipped === 1 ? "is not one" : "are not"}` : ""}.
            {" "}Put {part.length} in the box above{named.length ? `, ${named.length} with a first name for the greeting` : found.names ? "" : " (no name column found, so no greeting)"}.
          </p>
          {batches > 1 && (
            <p className="flex flex-wrap items-center gap-2">
              <label htmlFor="inv-batch">Send</label>
              <select id="inv-batch" value={batch} onChange={(e) => found && fill(found, Number(e.target.value))} className="input min-h-11 w-auto">
                {Array.from({ length: batches }, (_, b) => (
                  <option key={b} value={b}>{b * MAX_EMAILS + 1}–{Math.min((b + 1) * MAX_EMAILS, found.people.length)}</option>
                ))}
              </select>
              <span>Resend&apos;s free plan sends 100 a day, so send one batch a day.</span>
            </p>
          )}
        </div>
      )}
    </div>
  );
}
