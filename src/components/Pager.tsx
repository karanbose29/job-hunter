import Link from "next/link";

/**
 * "Newer" / "Older" links for one paged list. `param` names this list's cursor in the URL
 * (`<param>` and `<param>_dir`); other lists' positions in `current` are kept.
 */
export function Pager({ path, param, older, newer, current, label }: {
  path: string; param: string; older: string | null; newer: string | null;
  current: Record<string, string | string[] | undefined>; label: string;
}) {
  if (!older && !newer) return null;
  const href = (cursor: string, dir: "older" | "newer") => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(current)) {
      if (k === param || k === `${param}_dir` || k === "ok" || k === "err") continue;
      // A filter with several values (Jobs' cities) keeps them all.
      for (const one of typeof v === "string" ? [v] : v ?? []) q.append(k, one);
    }
    q.set(param, cursor);
    q.set(`${param}_dir`, dir);
    return `${path}?${q.toString()}`;
  };
  return (
    <nav aria-label={`${label} pages`} className="flex gap-2 text-sm">
      {newer ? <Link href={href(newer, "newer")} className="btn">← Newer</Link> : <span />}
      {older && <Link href={href(older, "older")} className="btn">Older →</Link>}
    </nav>
  );
}
