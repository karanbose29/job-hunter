import { Icon } from "@/components/Icon";
import { COLUMN_LABEL, COLUMNS, type Column } from "@/lib/services/applications";

/** Made-up jobs and employers. */
const SAMPLE: Record<Column, { title: string; company: string; note: string; due?: boolean }[]> = {
  saved: [{ title: "Growth Lead", company: "Northwind", note: "Saved 9 Dec" }, { title: "Strategy Manager", company: "Halden", note: "Saved 8 Dec" }],
  preparing: [{ title: "Product Lead", company: "Acme", note: "2 drafts to review" }, { title: "Chief of Staff", company: "Orchard Health", note: "CV tailored" }],
  applied: [{ title: "Group PM", company: "Globex", note: "Applied 10 Dec" }, { title: "VP Operations", company: "Gull Logistics", note: "Applied 8 Dec" }],
  followup: [{ title: "Senior PM", company: "Initech", note: "Applied 4 Dec", due: true }],
  interviewing: [{ title: "Head of Product", company: "Umbrella", note: "Round 2, 15 Dec" }],
  offer: [],
  on_hold: [{ title: "COO", company: "Wren Retail", note: "No reply for 34 days" }],
};

/** A picture of the Track board for visitors. Hidden from screen readers, which get one sentence instead of thirty fragments. */
export function BoardShot() {
  return (
    <section aria-labelledby="shot-h" className="board-shot">
      <h2 id="shot-h">Track every application, and what it needs next</h2>
      <p className="sr-only">An example board: {COLUMNS.map((c) => COLUMN_LABEL[c]).join(", ")}.</p>
      <div aria-hidden="true">
        {COLUMNS.map((c) => (
          <div key={c} className="shot-col">
            <div className="shot-head">{COLUMN_LABEL[c]}<span className="tabular-nums">{SAMPLE[c].length}</span></div>
            {SAMPLE[c].map((j) => (
              <div key={j.title} className="shot-card">
                <strong>{j.title}</strong>
                <span className="text-secondary">{j.company}</span>
                <p>{j.note}</p>
                {j.due && <span className="tag tag-warn inline-flex items-center gap-1 w-fit"><Icon name="clock" size={13} />Follow-up due</span>}
              </div>
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}
