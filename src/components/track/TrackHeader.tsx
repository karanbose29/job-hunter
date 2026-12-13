import Link from "next/link";
import type { ReactNode } from "react";

type Tab = "board" | "list" | "tasks" | "contacts" | "archive";
const TABS: [Tab, string][] = [["board", "Board"], ["list", "List"], ["tasks", "Tasks"], ["contacts", "Contacts"], ["archive", "Archive"]];

/** The bar at the top of Track. Tasks and Contacts keep their own addresses; the rest are views of /track. */
export function TrackHeader({ tab, tasks, sort = "", children }: {
  tab: Tab;
  /** Open tasks, shown beside the tab. */
  tasks: number;
  /** The board's order, kept when moving between its views. */
  sort?: string;
  children?: ReactNode;
}) {
  const href = (t: Tab) => (t === "tasks" || t === "contacts" ? `/${t}` : `/track?view=${t}${sort && `&sort=${sort}`}`);
  return (
    <div className="track-bar">
      <h1>Track<span className="sr-only">: {TABS.find(([t]) => t === tab)![1]}</span></h1>
      <nav aria-label="Track views" className="seg">
        {TABS.map(([t, label]) => (
          <Link key={t} href={href(t)} aria-current={tab === t ? "page" : undefined}>
            {label}{t === "tasks" && tasks > 0 && <span className="seg-count"> {tasks}<span className="sr-only"> open</span></span>}
          </Link>
        ))}
      </nav>
      {children && <div className="track-end">{children}</div>}
    </div>
  );
}
