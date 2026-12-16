import Link from "next/link";
import { unsubscribeAction } from "./actions";

export const metadata = { title: "Stop alert emails · Job Hunter" };

/** From the link in an alert email. A button, not the link itself, turns emails off, so mail scanners that open links change nothing. */
export default async function UnsubscribePage({ searchParams }: PageProps<"/unsubscribe">) {
  const sp = await searchParams;
  const t = typeof sp.t === "string" ? sp.t : "";
  return (
    <section className="space-y-4 max-w-lg">
      <h1>Stop alert emails</h1>
      {sp.done === "1" ? (
        <p role="status" className="notice notice-ok">Done. You won&apos;t get alert emails any more. Account emails, such as password resets, still arrive.</p>
      ) : sp.done === "0" ? (
        <p role="alert" className="notice notice-err">That link didn&apos;t work. Sign in and turn email alerts off on the <Link href="/alerts" className="link">Job alerts</Link> page.</p>
      ) : (
        <form action={unsubscribeAction} className="space-y-3">
          <input type="hidden" name="t" value={t} />
          <p>Turn off Job Hunter alert emails for this account?</p>
          <button className="btn btn-primary">Stop alert emails</button>
        </form>
      )}
      <p className="hint">You can turn them on again from the <Link href="/alerts" className="link">Job alerts</Link> page.</p>
    </section>
  );
}
