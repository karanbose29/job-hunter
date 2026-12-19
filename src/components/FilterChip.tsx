import { Icon } from "@/components/Icon";
import type { SortKey } from "@/lib/fit/order";

/**
 * One quick filter: a chip that opens its choices, with Apply sending the whole form. Plain
 * <details> elements sharing a name, so one opens at a time and it works before scripts load. On a
 * phone the choices rise from the bottom of the screen, and tapping outside them closes it
 * (with <CloseFilters /> on the page).
 */
export function FilterChip({ label, value, children }: { label: string; value?: string; children: React.ReactNode }) {
  return (
    <details name="job-filter" className="filter-chip">
      <summary className={value ? "chip chip-set" : "chip"}>
        {value ? <><span className="sr-only">{label}: </span><span className="truncate max-w-[12rem]">{value}</span></> : label}
        <Icon name="chevronDown" size={14} />
      </summary>
      <fieldset className="filter-panel">
        <legend className="filter-panel-title">{label}</legend>
        <div className="space-y-1">{children}</div>
        <button className="btn btn-primary w-full justify-center mt-3">Apply</button>
      </fieldset>
    </details>
  );
}

/** The order of a list, as a chip like the filters: "Sort: Best fit". Sent as `sort` with the form. */
export function SortChip({ sort, options }: { sort: SortKey; options: { key: SortKey; label: string }[] }) {
  const current = options.find((o) => o.key === sort) ?? options[0];
  return (
    <details name="job-filter" className="filter-chip">
      <summary className="chip">Sort: {current.label}<Icon name="chevronDown" size={14} /></summary>
      <fieldset className="filter-panel">
        <legend className="filter-panel-title">Sort</legend>
        <div className="space-y-1">
          {options.map((o) => <label key={o.key} className="filter-option"><input type="radio" name="sort" value={o.key} defaultChecked={o.key === current.key} />{o.label}</label>)}
        </div>
        <button className="btn btn-primary w-full justify-center mt-3">Apply</button>
      </fieldset>
    </details>
  );
}
