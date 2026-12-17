import { CopyButton } from "@/components/CopyButton";
import { SubmitButton } from "@/components/SubmitButton";
import { InviteCsv } from "@/components/admin/InviteCsv";
import { revokeInviteAction, saveGroupLinkAction, sendInvitesAction } from "@/app/admin/actions";
import {
  bonusWords, EMAIL_STATES, groupLink, INVITE_DEFAULTS, INVITE_STATES, MAX_EMAILS, MAX_GROUP_USES, MAX_INVITE_CV, MAX_INVITE_RUNS, personalLink,
  type GroupLinkRow, type PersonalInviteRow,
} from "@/lib/invites";

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" }) : "");
const bonusText = (runs: number, cv: number) => bonusWords(runs, cv) || "no bonus";

function Num({ id, name, label, max, min = 0, value }: { id: string; name: string; label: string; max: number; min?: number; value: number }) {
  return (
    <span className="grid gap-1">
      <label htmlFor={id} className="hint">{label}</label>
      <input id={id} name={name} type="number" inputMode="numeric" step={1} min={min} max={max} defaultValue={value} required className="input min-h-11 w-24" />
    </span>
  );
}

/** /admin's Invites tab: personal invites by email, and group links with a sign-up bonus. */
export function InvitesView({ groups, personal, origin, canEmail }: { groups: GroupLinkRow[]; personal: PersonalInviteRow[]; origin: string; canEmail: boolean }) {
  const host = origin.replace(/^https?:\/\//, "");
  return (
    <div className="grid max-w-3xl gap-4">
      <section className="card space-y-3" aria-labelledby="inv-send">
        <h2 id="inv-send" className="text-base font-medium">Invite people by email</h2>
        <p className="hint">
          Each person gets an email from hello@job-hunter.tech with their own link. It works once, for 30 days, and gives the bonus when they sign up.
          If the CSV has names, the email starts &quot;Hi Ana,&quot;. We keep the address and name only until they join, you revoke the invite, or it expires.
          Resend&apos;s free plan sends 100 emails a day. Anyone can still sign up without an invite.
        </p>
        {!canEmail && <p className="notice notice-warn" role="status">Email is not set up here (RESEND_API_KEY), so invites are made but not sent. Copy each link from the list below.</p>}
        <form className="grid gap-3">
          <span className="grid gap-1">
            <label htmlFor="inv-emails" className="hint">Email addresses, up to {MAX_EMAILS} at a time, one per line or separated by commas</label>
            <textarea id="inv-emails" name="emails" rows={4} required autoComplete="off" spellCheck={false} className="input" />
          </span>
          <InviteCsv boxId="inv-emails" />
          <span className="flex flex-wrap items-end gap-2">
            <span className="grid min-w-0 flex-1 gap-1">
              <label htmlFor="inv-group" className="hint">Group (optional, shown as their join link)</label>
              <input id="inv-group" name="group" maxLength={60} placeholder="wave-3" autoComplete="off" className="input min-h-11" />
            </span>
            <Num id="inv-runs" name="runs" label="Extra runs" max={MAX_INVITE_RUNS} value={INVITE_DEFAULTS.runs} />
            <Num id="inv-cv" name="cv" label="Extra CV builds" max={MAX_INVITE_CV} value={INVITE_DEFAULTS.cv} />
          </span>
          <SubmitButton formAction={sendInvitesAction} className="btn btn-primary justify-self-start">{canEmail ? "Send invites" : "Make invite links"}</SubmitButton>
        </form>
      </section>

      <section className="card space-y-3" aria-labelledby="inv-groups">
        <h2 id="inv-groups" className="text-base font-medium">Group links</h2>
        <p className="hint">
          One link for a WhatsApp group or community, such as {host}/join/pm-jobs-bengaluru. Everyone who signs up from it gets the bonus once, up to the use limit,
          and shows that group on Users and Funnel. When it is off or full, people can still sign up from it, without the bonus.
        </p>
        <form className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="new" value="1" />
          <span className="grid min-w-0 flex-1 basis-48 gap-1">
            <label htmlFor="grp-name" className="hint">Group name</label>
            <input id="grp-name" name="group" maxLength={60} required placeholder="pm-jobs-bengaluru" autoComplete="off" className="input min-h-11" />
          </span>
          <Num id="grp-runs" name="runs" label="Extra runs" max={MAX_INVITE_RUNS} value={INVITE_DEFAULTS.runs} />
          <Num id="grp-cv" name="cv" label="Extra CV builds" max={MAX_INVITE_CV} value={INVITE_DEFAULTS.cv} />
          <Num id="grp-uses" name="uses" label="Use limit" min={1} max={MAX_GROUP_USES} value={INVITE_DEFAULTS.uses} />
          <SubmitButton formAction={saveGroupLinkAction} className="btn btn-primary">Make link</SubmitButton>
        </form>
        {groups.length === 0 ? <p className="hint">No group links yet.</p> : (
          <ul className="space-y-2">
            {groups.map((g) => {
              const full = g.uses >= g.max_uses;
              const keep = (active: boolean) => (
                <>
                  <input type="hidden" name="group" value={g.code} />
                  <input type="hidden" name="active" value={active ? "on" : "off"} />
                </>
              );
              return (
                <li key={g.id} className="rounded-md border border-border p-3 space-y-2">
                  <p className="font-medium break-all">{host}/join/{g.code}</p>
                  <p className="hint tabular-nums">
                    {g.active ? (full ? "Full" : "On") : "Off"} · {bonusText(g.bonus_runs, g.bonus_cv)} · used {g.uses} of {g.max_uses}
                    {g.last_used_at ? ` · last ${day(g.last_used_at)}` : ""} · made {day(g.created_at)}
                  </p>
                  <div className="flex flex-wrap items-start gap-2">
                    <CopyButton text={groupLink(origin, g.code)} label="Copy link" />
                    <form>
                      {keep(!g.active)}
                      <input type="hidden" name="runs" value={g.bonus_runs} />
                      <input type="hidden" name="cv" value={g.bonus_cv} />
                      <input type="hidden" name="uses" value={g.max_uses} />
                      <SubmitButton formAction={saveGroupLinkAction} className="btn">{g.active ? "Turn off" : "Turn on"}</SubmitButton>
                    </form>
                    <details>
                      <summary className="btn cursor-pointer">Change…</summary>
                      <form className="mt-2 flex flex-wrap items-end gap-2">
                        {keep(g.active)}
                        <Num id={`g-runs-${g.id}`} name="runs" label="Extra runs" max={MAX_INVITE_RUNS} value={g.bonus_runs} />
                        <Num id={`g-cv-${g.id}`} name="cv" label="Extra CV builds" max={MAX_INVITE_CV} value={g.bonus_cv} />
                        <Num id={`g-uses-${g.id}`} name="uses" label="Use limit" min={1} max={MAX_GROUP_USES} value={g.max_uses} />
                        <SubmitButton formAction={saveGroupLinkAction} className="btn btn-primary">Save</SubmitButton>
                      </form>
                      <p className="hint mt-1">A change applies to people who sign up from now on.</p>
                    </details>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="card space-y-3" aria-labelledby="inv-personal">
        <h2 id="inv-personal" className="text-base font-medium">Invites sent</h2>
        {personal.length === 0 ? <p className="hint">No invites yet.</p> : (
          <ul className="space-y-2">
            {personal.map((p) => (
              <li key={p.id} className="rounded-md border border-border p-3 space-y-2">
                <p className="font-medium break-all">{p.email ? <>{p.first_name ? `${p.first_name} · ` : ""}{p.email}</> : <span className="hint">Address deleted</span>}</p>
                <p className="hint">
                  {INVITE_STATES[p.state]}{p.state === "joined" && p.used_at ? ` ${day(p.used_at)}` : ""}
                  {p.state === "pending" && p.email_status ? ` · ${EMAIL_STATES[p.email_status]}` : ""}
                  {" · "}{bonusText(p.bonus_runs, p.bonus_cv)}{p.group ? ` · group ${p.group}` : ""} · made {day(p.created_at)}
                  {p.state === "pending" && p.expires_at ? ` · ends ${day(p.expires_at)}` : ""}
                </p>
                {p.state === "pending" && (
                  <div className="flex flex-wrap items-start gap-2">
                    <CopyButton text={personalLink(origin, p.code)} label="Copy link" />
                    <form>
                      <input type="hidden" name="invite" value={p.id} />
                      <SubmitButton formAction={revokeInviteAction} className="btn">Revoke</SubmitButton>
                    </form>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        <p className="hint">Shows the latest 200. Used, revoked and expired invites keep no email address or name.</p>
      </section>
    </div>
  );
}
