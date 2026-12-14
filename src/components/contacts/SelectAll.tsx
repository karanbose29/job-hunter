"use client";

/** Ticks or clears every person on this page of the table. */
export function SelectAll({ count }: { count: number }) {
  return (
    <label className="flex items-center gap-2 text-sm min-h-10">
      <input type="checkbox" onChange={(e) => {
        const on = e.currentTarget.checked;
        e.currentTarget.form?.querySelectorAll<HTMLInputElement>('input[name="id"]').forEach((b) => { b.checked = on; });
      }} /> All {count} here
    </label>
  );
}
