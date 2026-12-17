import { SubmitButton } from "@/components/SubmitButton";
import { setAiBudgetAction, setAiPriceAction } from "@/app/admin/actions";
import { budgetLeft, KINDS, tokens, units, usd, WINDOWS, type UsageSummary } from "@/lib/admin-usage";
import type { AiKind } from "@/lib/ai/hosted-usage";
import { engineName, isProvider } from "@/lib/ai/providers";

const day = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const modelName = (key: string) => {
  const [p, m] = key.split(" ");
  return isProvider(p) && m ? engineName(p, m) : key;
};

/** /admin's AI use tab: the prepaid budget, four windows of calls, tokens and estimated cost, and the prices used. */
export function AiUse({ u, current }: { u: UsageSummary; current: string | null }) {
  const b = budgetLeft(u.budget);
  const models = [...new Set([...(current ? [current] : []), ...u.models, ...Object.keys(u.prices)])];
  const unpricedModels = models.filter((m) => !u.prices[m]);
  return (
    <div className="space-y-4">
      <section className="card space-y-3" aria-labelledby="budget-h">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="budget-h" className="text-base">Prepaid budget</h2>
          <p className="hint">Estimated spend since {day(u.budget.since)}: <span className="tabular-nums">{usd(u.budget.spent)}</span></p>
        </div>
        <p className="text-2xl font-semibold tabular-nums">
          {b.over ? `${usd(u.budget.spent - u.budget.amount)} over` : `${usd(b.left)} left`} <span className="text-base font-normal text-muted">of {usd(u.budget.amount)}</span>
        </p>
        <div className="h-2 overflow-hidden rounded-full bg-border" role="img" aria-label={`${Math.round(b.share * 100)}% of the budget spent`}>
          <div className={`h-full ${b.share >= 0.8 ? "bg-bad" : "bg-accent"}`} style={{ width: `${Math.max(b.share * 100, b.share > 0 ? 1 : 0)}%` }} />
        </div>
        {u.budget.unpriced > 0 && (
          <p className="notice notice-warn text-sm">{u.budget.unpriced} {u.budget.unpriced === 1 ? "call" : "calls"} since then {u.budget.unpriced === 1 ? "has" : "have"} no price yet, so the spend is too low. Set the price below.</p>
        )}
        <details className="text-sm">
          <summary className="link cursor-pointer w-fit">Change budget…</summary>
          <form className="mt-2 flex flex-wrap items-end gap-2">
            <span className="grid gap-1">
              <label htmlFor="b-amount" className="hint">Amount (US$)</label>
              <input id="b-amount" name="amount" inputMode="decimal" defaultValue={u.budget.amount.toFixed(2)} className="input min-h-11 w-28" />
            </span>
            <span className="grid gap-1">
              <label htmlFor="b-since" className="hint">Counted from</label>
              <input id="b-since" name="since" type="date" defaultValue={u.budget.since} className="input min-h-11" />
            </span>
            <SubmitButton formAction={setAiBudgetAction} className="btn btn-primary">Save</SubmitButton>
          </form>
          <p className="hint mt-1">When you top up, set the new amount and the day you paid.</p>
        </details>
      </section>

      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {u.windows.map((w) => {
          const kinds = (Object.keys(KINDS) as AiKind[]).filter((k) => w.byKind[k]);
          return (
            <li key={w.key} className="card space-y-2">
              <h3 className="text-sm font-medium">{WINDOWS[w.key]}</h3>
              <p className="tabular-nums"><span className="text-2xl font-semibold">{w.calls.toLocaleString("en-IN")}</span> <span className="hint">{w.calls === 1 ? "call" : "calls"}{w.failed ? `, ${w.failed} failed` : ""}</span></p>
              <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 text-sm tabular-nums">
                {kinds.map((k) => (
                  <div key={k} className="contents">
                    <dt className="text-muted">{KINDS[k]}</dt>
                    <dd className="text-right">{w.byKind[k]!.calls}{w.byKind[k]!.units > 0 ? <span className="hint"> · {units(w.byKind[k]!.units)} {w.byKind[k]!.units === 1 ? "run" : "runs"}</span> : null}</dd>
                  </div>
                ))}
                <div className="contents"><dt className="text-muted">Tokens in</dt><dd className="text-right">{tokens(w.input)}</dd></div>
                <div className="contents"><dt className="text-muted">Tokens out</dt><dd className="text-right">{tokens(w.output)}</dd></div>
              </dl>
              <p className="border-t border-border pt-2 text-sm tabular-nums">
                <span className="text-muted">Estimated cost</span> <strong className="float-right">{usd(w.cost)}</strong>
              </p>
              {w.unpriced > 0 && <p className="hint">Leaves out {w.unpriced} {w.unpriced === 1 ? "call" : "calls"} with no price.</p>}
              {w.counted !== w.calls && <p className="hint">Daily limit count: {w.counted.toLocaleString("en-IN")}.</p>}
            </li>
          );
        })}
      </ul>
      <p className="hint">
        {u.recordedSince ? `Calls are recorded from ${day(u.recordedSince)}.` : "No calls recorded yet."} Before that, only the daily limit count was kept.
        Days run on UTC, like the limits. Runs are each person&apos;s allowance (adapting or improving a CV takes 0.25). Admin tests are not counted in any allowance but do cost money.
        The cost is an estimate from the prices below: it leaves out cached-input discounts, so the provider&apos;s bill is the real figure.
      </p>

      <section className="card space-y-3" aria-labelledby="prices-h">
        <h2 id="prices-h" className="text-base">Prices</h2>
        <p className="hint">
          US$ per million tokens, copied from the provider&apos;s pricing page. Thinking is billed as output. Set a spending limit in the provider&apos;s console too: this page only estimates.
        </p>
        {unpricedModels.length > 0 && <p className="notice notice-warn text-sm">No price yet for {unpricedModels.map(modelName).join(", ")}.</p>}
        <ul className="space-y-2">
          {models.map((m) => (
            <li key={m}>
              <form className="flex flex-wrap items-end gap-2">
                <input type="hidden" name="model" value={m} />
                <p className="min-w-48 flex-1 text-sm font-medium">{modelName(m)}{m === current && <span className="hint font-normal"> · in use</span>}</p>
                <span className="grid gap-1">
                  <label htmlFor={`pi-${m}`} className="hint">Input</label>
                  <input id={`pi-${m}`} name="in" inputMode="decimal" defaultValue={u.prices[m]?.in ?? ""} className="input min-h-10 w-24" />
                </span>
                <span className="grid gap-1">
                  <label htmlFor={`po-${m}`} className="hint">Output</label>
                  <input id={`po-${m}`} name="out" inputMode="decimal" defaultValue={u.prices[m]?.out ?? ""} className="input min-h-10 w-24" />
                </span>
                <SubmitButton formAction={setAiPriceAction} className="btn">Save</SubmitButton>
              </form>
            </li>
          ))}
        </ul>
        <p className="hint">Empty both and save to clear a price.</p>
      </section>
    </div>
  );
}
