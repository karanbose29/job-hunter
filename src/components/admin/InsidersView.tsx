import { SubmitButton } from "@/components/SubmitButton";
import { showWhatsApp } from "@/lib/insiders";
import { runsNum } from "@/lib/credits";
import { decideFriendInviteAction } from "@/app/admin/actions";

/** One Insider as admin_list_insiders returns them (migration 20270106100000_referrals_insiders.sql). */
export type InsiderRow = {
  user_id: string; account_email: string | null; contact_email: string; whatsapp: string;
  agreed_at: string; bonus_at: string | null; extra: number | string; runs_used: number | string;
};
/** One friend invite as admin_list_referrals returns it. */
export type FriendRow = {
  friend_id: string; friend_email: string | null; referrer_id: string; referrer_email: string | null;
  status: "waiting" | "paid" | "held" | "refused" | "capped"; reason: string | null; created_at: string; decided_at: string | null;
};

const day = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
const STATUS: Record<FriendRow["status"], string> = {
  waiting: "Waiting for their profile", paid: "Paid", held: "Being checked", refused: "Refused", capped: "Over the 5-friend limit",
};
const REASON: Record<string, string> = {
  same_contact: "same email or phone as a profile it was compared with",
  same_name: "same name as a profile it was compared with",
  same_facts: "most CV lines match a profile it was compared with",
  cap: "the inviter already has 5 friends counted",
  admin: "refused on /admin",
};

export function readInsiders(data: unknown): InsiderRow[] {
  return Array.isArray(data) ? (data as InsiderRow[]) : [];
}
export function readFriends(data: unknown): { counts: Record<string, number>; rows: FriendRow[] } {
  const d = (data ?? {}) as { counts?: Record<string, number> | null; rows?: FriendRow[] };
  return { counts: d.counts ?? {}, rows: Array.isArray(d.rows) ? d.rows : [] };
}

/** /admin?tab=insiders: who joined Insiders, with how to reach them, and every friend invite. */
export function InsidersView({ insiders, friends }: { insiders: InsiderRow[]; friends: { counts: Record<string, number>; rows: FriendRow[] } }) {
  const held = friends.rows.filter((r) => r.status === "held");
  return (
    <div className="space-y-5">
      <section className="card space-y-3" aria-labelledby="insiders-admin-h">
        <h2 id="insiders-admin-h">Job Hunter Insiders <span className="hint font-normal tabular-nums">{insiders.length}</span></h2>
        <p className="hint text-sm">People who agreed to be contacted by email, phone or WhatsApp for feedback. Test accounts are left out. Use these details only to ask for feedback; leaving deletes them.</p>
        {insiders.length === 0 ? <p>No one has joined yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm [&_th]:pr-3 [&_th]:pb-1 [&_td]:py-2 [&_td]:pr-3 [&_td]:align-top">
              <thead><tr className="text-left"><th>Account</th><th>WhatsApp</th><th>Email for feedback</th><th>Joined</th><th>10 runs</th><th>Runs this month</th></tr></thead>
              <tbody>
                {insiders.map((i) => (
                  <tr key={i.user_id} className="border-t border-border">
                    <td>{i.account_email ?? "No email"}</td>
                    <td className="whitespace-nowrap"><a className="link" href={`https://wa.me/${i.whatsapp.slice(1)}`} target="_blank" rel="noopener noreferrer">{showWhatsApp(i.whatsapp)}</a></td>
                    <td><a className="link" href={`mailto:${i.contact_email}`}>{i.contact_email}</a></td>
                    <td className="whitespace-nowrap">{day(i.agreed_at)}</td>
                    <td>{i.bonus_at ? `Given ${day(i.bonus_at)}` : "Not yet"}</td>
                    <td className="tabular-nums">{runsNum(Number(i.runs_used) || 0)}{Number(i.extra) > 0 && <span className="hint"> · {runsNum(Number(i.extra))} extra left</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card space-y-3" aria-labelledby="friends-admin-h">
        <h2 id="friends-admin-h">Friend invites</h2>
        <p className="hint text-sm">
          {(["paid", "waiting", "held", "refused", "capped"] as const).map((k) => `${friends.counts[k] ?? 0} ${STATUS[k].toLowerCase()}`).join(" · ")}.
          A friend who approves a profile earns 5 extra runs for both people, for up to 5 friends each. A profile like the inviter&apos;s, or another of their friends&apos;, waits here for you.
        </p>
        {held.length > 0 && (
          <div className="space-y-2">
            <h3 className="font-medium">Being checked</h3>
            <ul className="divide-y divide-border">
              {held.map((r) => (
                <li key={r.friend_id} className="py-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                  <span className="flex-1 min-w-60"><strong>{r.friend_email ?? "No email"}</strong>, invited by {r.referrer_email ?? "no email"}: {REASON[r.reason ?? ""] ?? "looks alike"}.</span>
                  <form action={decideFriendInviteAction} className="flex gap-2">
                    <input type="hidden" name="friend" value={r.friend_id} />
                    <SubmitButton className="btn" name="pay" value="1">Pay both</SubmitButton>
                    <SubmitButton className="btn" name="pay" value="0">Refuse</SubmitButton>
                  </form>
                </li>
              ))}
            </ul>
          </div>
        )}
        {friends.rows.length === 0 ? <p>No friend invites yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm [&_th]:pr-3 [&_th]:pb-1 [&_td]:py-2 [&_td]:pr-3 [&_td]:align-top">
              <thead><tr className="text-left"><th>Friend</th><th>Invited by</th><th>Signed up</th><th>Status</th></tr></thead>
              <tbody>
                {friends.rows.map((r) => (
                  <tr key={r.friend_id} className="border-t border-border">
                    <td>{r.friend_email ?? "No email"}</td>
                    <td>{r.referrer_email ?? "No email"}</td>
                    <td className="whitespace-nowrap">{day(r.created_at)}</td>
                    <td>{STATUS[r.status]}{r.reason && r.status !== "held" && <span className="hint"> ({REASON[r.reason] ?? r.reason})</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
