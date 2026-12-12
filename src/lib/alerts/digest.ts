/** The alert digest: what needs the candidate. Built by the database (alert_digest); rendered here. */

type Section<T> = { count: number; items: T[] };
export type Digest = {
  today: string;
  tasks: Section<{ id: string; title: string; due_on: string; job_id: string | null; job_title: string | null; company: string | null }> & { overdue: number };
  follow_ups: Section<{ id: string; job_id: string; title: string; company: string; follow_up_from: string }>;
  confirm: Section<{ id: string; job_id: string; title: string; company: string }>;
  jobs: Section<{ id: string; title: string; company: string; location: string | null; match_level: "meets" | "partly" }>;
};

export const EMPTY_DIGEST = (today: string): Digest => ({
  today, tasks: { count: 0, overdue: 0, items: [] }, follow_ups: { count: 0, items: [] }, confirm: { count: 0, items: [] }, jobs: { count: 0, items: [] },
});

export const digestTotal = (d: Digest) => d.tasks.count + d.follow_ups.count + d.confirm.count + d.jobs.count;

/** Drop the new-jobs section (job discovery is switched off). */
export const withoutJobs = (d: Digest): Digest => ({ ...d, jobs: { count: 0, items: [] } });

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const more = (shown: number, count: number) => (count > shown ? `…and ${count - shown} more` : "");

export function digestSubject(d: Digest): string {
  const parts = [
    d.tasks.count && plural(d.tasks.count, "task") + " due",
    d.follow_ups.count && plural(d.follow_ups.count, "follow-up"),
    d.confirm.count && plural(d.confirm.count, "application") + " to confirm",
    d.jobs.count && plural(d.jobs.count, "new matching job"),
  ].filter(Boolean);
  return `Job Hunter: ${parts.join(", ")}`;
}

type Line = { text: string; href: string };
function sections(d: Digest, appUrl: string): { title: string; lines: Line[]; tail: string }[] {
  const job = (id: string) => `${appUrl}/jobs/${id}`;
  return [
    { title: d.tasks.overdue ? `Tasks due (${d.tasks.overdue} overdue)` : "Tasks due", count: d.tasks.count,
      lines: d.tasks.items.map((t) => ({ text: `${t.title}${t.job_title ? ` (${t.job_title}, ${t.company})` : ""}${t.due_on < d.today ? `, overdue since ${t.due_on}` : ""}`, href: t.job_id ? job(t.job_id) : `${appUrl}/tasks` })),
      tail: more(d.tasks.items.length, d.tasks.count) },
    { title: "No reply for 7 days: time to follow up", count: d.follow_ups.count,
      lines: d.follow_ups.items.map((a) => ({ text: `${a.title}, ${a.company}`, href: job(a.job_id) })), tail: more(d.follow_ups.items.length, d.follow_ups.count) },
    { title: "Did you submit these?", count: d.confirm.count,
      lines: d.confirm.items.map((a) => ({ text: `${a.title}, ${a.company}`, href: job(a.job_id) })), tail: more(d.confirm.items.length, d.confirm.count) },
    { title: "New jobs that match your preferences", count: d.jobs.count,
      lines: d.jobs.items.map((j) => ({ text: `${j.title}, ${j.company}${j.location ? `, ${j.location}` : ""}${j.match_level === "partly" ? " (partly matches)" : ""}`, href: `${appUrl}/sources?match=fits` })),
      tail: more(d.jobs.items.length, d.jobs.count) },
  ].filter((s) => s.count > 0);
}

/** Plain-text and HTML email for a digest. Links go to the app; nothing in it acts without the candidate. */
export function renderDigestEmail(d: Digest, o: { appUrl: string; unsubscribeUrl: string; frequency: "daily" | "weekly" }) {
  const secs = sections(d, o.appUrl);
  const footer = `You get this ${o.frequency} because you turned on email alerts. Change them: ${o.appUrl}/alerts\nStop these emails: ${o.unsubscribeUrl}`;
  const text = [
    "Here's what needs you in your job search.",
    ...secs.map((s) => [s.title, ...s.lines.map((l) => `- ${l.text}\n  ${l.href}`), s.tail].filter(Boolean).join("\n")),
    `Open Job Hunter: ${o.appUrl}/alerts`,
    "Matches are a guide from your stated preferences, not a judgement of your chances. Job Hunter never applies or sends messages for you.",
    footer,
  ].join("\n\n");
  const html = `<!doctype html><html><body style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;color:#1c1917;max-width:560px;margin:0 auto;padding:16px;line-height:1.5">
<p>Here's what needs you in your job search.</p>
${secs.map((s) => `<h2 style="font-size:16px;margin:20px 0 6px">${esc(s.title)}</h2><ul style="padding-left:18px;margin:0">${s.lines.map((l) => `<li><a href="${esc(l.href)}" style="color:#1d4ed8">${esc(l.text)}</a></li>`).join("")}</ul>${s.tail ? `<p style="color:#57534e;margin:4px 0">${esc(s.tail)}</p>` : ""}`).join("\n")}
<p style="margin-top:20px"><a href="${esc(o.appUrl)}/alerts" style="color:#1d4ed8">Open Job Hunter</a></p>
<p style="color:#57534e;font-size:13px">Matches are a guide from your stated preferences, not a judgement of your chances. Job Hunter never applies or sends messages for you.</p>
<p style="color:#57534e;font-size:13px">You get this ${o.frequency} because you turned on email alerts. <a href="${esc(o.appUrl)}/alerts" style="color:#57534e">Change them</a> · <a href="${esc(o.unsubscribeUrl)}" style="color:#57534e">Stop these emails</a></p>
</body></html>`;
  return { subject: digestSubject(d), text, html };
}
