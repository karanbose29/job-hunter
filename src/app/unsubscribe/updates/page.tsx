import Link from "next/link";
import { unsubscribeUpdatesAction } from "./actions";

export const metadata = { title: "Stop update and offer emails · Job Hunter" };

/** From the link in an update or offer email. A button, not the link itself, stops them, so mail scanners that open links change nothing. */
export default async function UnsubscribeUpdatesPage({ searchParams }: PageProps<"/unsubscribe/updates">) {
  const sp = await searchParams;
  const t = typeof sp.t === "string" ? sp.t : "";
  return (
    <section className="space-y-4 max-w-lg">
      <h1>Stop update and offer emails</h1>
      {sp.done === "1" ? (
        <p role="status" className="notice notice-ok">Done. You won&apos;t get updates or partner offers from Job Hunter any more. Account emails, such as password resets, and alerts you turned on still arrive.</p>
      ) : sp.done === "0" ? (
        <p role="alert" className="notice notice-err">That link didn&apos;t work. Sign in and turn these emails off on the <Link href="/account#emails" className="link">Settings</Link> page, or email hello@job-hunter.tech.</p>
      ) : (
        <form action={unsubscribeUpdatesAction} className="space-y-3">
          <input type="hidden" name="t" value={t} />
          <p>Stop updates and partner offers from Job Hunter for this account?</p>
          <button className="btn btn-primary">Stop these emails</button>
        </form>
      )}
      <p className="hint">You can choose them again on the <Link href="/account#emails" className="link">Settings</Link> page.</p>
    </section>
  );
}
