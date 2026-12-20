import Link from "next/link";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { requireUser } from "@/lib/auth";
import { digestTotal } from "@/lib/alerts/digest";
import { shortDate } from "@/lib/dates";
import { alertEmailEnabled, getAlertSettings, myDigest, recentDeliveries, WEEKDAYS } from "@/lib/services/alerts";
import { sourcesEnabled } from "@/lib/services/sources";
import { saveAlertsAction } from "./actions";
import { TutorialButton } from "@/components/TutorialButton";

export const metadata = { title: "Job alerts · Job Hunter" };

const STATUS: Record<string, string> = { sent: "Sent", failed: "Couldn't send", skipped: "Nothing to send", sending: "Sending" };

export default async function AlertsPage({ searchParams }: PageProps<"/alerts">) {
  const sp = await searchParams;
  const { supabase, user } = await requireUser();
  const ctx = { supabase, userId: user.id };
  const [d, settings, deliveries] = await Promise.all([myDigest(ctx), getAlertSettings(ctx), recentDeliveries(ctx)]);
  const jobsOn = sourcesEnabled();
  return (
    <section className="mx-auto max-w-[720px] space-y-6">
      <div>
        <div className="page-title"><h1>Job alerts</h1><TutorialButton page="alerts" /></div>
        <p className="text-secondary">What needs you in your search, in one place. The same list can come to you by email.</p>
      </div>
      <Flash ok={sp.ok} err={sp.err} />

      <section aria-labelledby="now-h" className="space-y-4">
        <h2 id="now-h">Needs you now</h2>
        {digestTotal(d) === 0 && <p className="hint">Nothing needs you right now.</p>}
        {d.tasks.count > 0 && (
          <div className="card space-y-2">
            <h3 className="font-semibold">Tasks due {d.tasks.overdue > 0 && <span className="text-bad text-sm font-normal">({d.tasks.overdue} overdue)</span>}</h3>
            <ul className="text-sm space-y-1">
              {d.tasks.items.map((t) => (
                <li key={t.id}>
                  {t.title}
                  <span className="hint"> · {t.due_on < d.today ? <span className="text-bad">overdue since {shortDate(t.due_on, d.today)}</span> : "today"}</span>
                  {t.job_id && <> · <Link href={`/jobs/${t.job_id}`} className="link">{t.job_title}, {t.company}</Link></>}
                </li>
              ))}
            </ul>
            <Link href="/tasks" className="link text-sm">{d.tasks.count > d.tasks.items.length ? `All ${d.tasks.count} tasks` : "All tasks"}</Link>
          </div>
        )}
        {d.follow_ups.count > 0 && (
          <div className="card space-y-2">
            <h3 className="font-semibold">No reply for 7 days: time to follow up</h3>
            <ul className="text-sm space-y-1">{d.follow_ups.items.map((a) => <li key={a.id}><Link href={`/jobs/${a.job_id}`} className="link">{a.title}, {a.company}</Link></li>)}</ul>
            <Link href="/track" className="link text-sm">Open Track</Link>
          </div>
        )}
        {d.confirm.count > 0 && (
          <div className="card space-y-2">
            <h3 className="font-semibold">Did you submit these?</h3>
            <p className="hint text-sm">You opened the employer&apos;s site. Confirm on the job page whether you applied.</p>
            <ul className="text-sm space-y-1">{d.confirm.items.map((a) => <li key={a.id}><Link href={`/jobs/${a.job_id}`} className="link">{a.title}, {a.company}</Link></li>)}</ul>
          </div>
        )}
        {d.jobs.count > 0 && (
          <div className="card space-y-2">
            <h3 className="font-semibold">New jobs that match your preferences</h3>
            <ul className="text-sm space-y-1">
              {d.jobs.items.map((j) => <li key={j.id}>{j.title}, {j.company}{j.location ? `, ${j.location}` : ""}{j.match_level === "partly" && <span className="hint"> · partly matches</span>}</li>)}
            </ul>
            <Link href="/sources?match=fits" className="link text-sm">See them in Jobs</Link>
            <p className="hint text-xs">From the job boards you follow, as of their last check. A guide from your stated preferences, not a judgement of your chances.</p>
          </div>
        )}
      </section>

      <section aria-labelledby="email-h" className="card space-y-4">
        <h2 id="email-h">Email</h2>
        {!alertEmailEnabled() && <p className="notice notice-warn text-sm">These emails aren&apos;t being sent yet. You can choose your settings now; they start once sending is switched on.</p>}
        <form action={saveAlertsAction} className="space-y-4">
          <label className="flex items-start gap-2">
            <input type="checkbox" name="email_enabled" defaultChecked={settings.email_enabled} className="mt-1" />
            <span>Email me this list to <strong>{user.email}</strong> <span className="hint block">Only when something needs you. Every email has a link to stop them.</span></span>
          </label>
          <fieldset className="flex flex-wrap items-end gap-3">
            <legend className="label">How often</legend>
            <label className="flex items-center gap-2"><input type="radio" name="frequency" value="daily" defaultChecked={settings.frequency === "daily"} /> Daily, about 9 am</label>
            <label className="flex items-center gap-2"><input type="radio" name="frequency" value="weekly" defaultChecked={settings.frequency === "weekly"} /> Weekly on</label>
            <label>
              <span className="sr-only">Day of the week</span>
              <select name="weekday" defaultValue={settings.weekday} className="input">
                {WEEKDAYS.map((w, i) => <option key={w} value={i + 1}>{w}</option>)}
              </select>
            </label>
          </fieldset>
          <fieldset className="space-y-1">
            <legend className="label">Include</legend>
            <label className="flex items-center gap-2"><input type="checkbox" name="include_tasks" defaultChecked={settings.include_tasks} /> Tasks due today or overdue</label>
            <label className="flex items-center gap-2"><input type="checkbox" name="include_follow_ups" defaultChecked={settings.include_follow_ups} /> Follow-ups and applications to confirm</label>
            {jobsOn && <label className="flex items-center gap-2"><input type="checkbox" name="include_jobs" defaultChecked={settings.include_jobs} /> New jobs that match your preferences</label>}
            {!jobsOn && <input type="hidden" name="include_jobs" value={settings.include_jobs ? "on" : ""} />}
          </fieldset>
          <SubmitButton className="btn btn-primary">Save</SubmitButton>
        </form>
        {deliveries.length > 0 && (
          <div className="space-y-1">
            <h3 className="text-sm font-semibold">Recent emails</h3>
            <ul className="text-sm hint">
              {deliveries.map((x) => <li key={x.id}>{shortDate(x.period)}: {STATUS[x.status]}{x.status === "failed" && x.detail ? ` (${x.detail})` : ""}</li>)}
            </ul>
          </div>
        )}
      </section>
    </section>
  );
}
