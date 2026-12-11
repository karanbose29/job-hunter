"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";

/** Changes the board's order by updating the address, so the choice survives a reload. */
export function SortSelect({ value, options }: { value: string; options: Record<string, string> }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  return (
    <label className="flex items-center gap-2 text-[13px] text-muted whitespace-nowrap">
      Sort by
      <select className="select text-sm text-foreground w-auto" value={value} onChange={(e) => {
        const p = new URLSearchParams(params.toString());
        p.set("sort", e.target.value);
        p.delete("ok"); p.delete("err");
        router.push(`${pathname}?${p.toString()}`);
      }}>
        {Object.entries(options).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
      </select>
    </label>
  );
}
