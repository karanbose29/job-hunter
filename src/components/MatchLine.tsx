import { MATCH_LABEL, type Criterion, type Match } from "@/lib/fit/match";

const RESULT: Record<Criterion["result"], string> = { meets: "Yes", partly: "Partly", misses: "No", unknown: "Check" };

/** How a posting compares with the candidate's preferences, with the reason for each point on request. */
export function MatchLine({ m }: { m: Match }) {
  return (
    <details className="text-sm">
      <summary className="cursor-pointer">
        <span className="pill">{MATCH_LABEL[m.level]}</span>
        {m.to_check > 0 && <span className="hint"> · {m.to_check} to check</span>}
        <span className="hint"> · why</span>
      </summary>
      <dl className="mt-2 grid grid-cols-[auto_auto_1fr] gap-x-3 gap-y-1">
        {m.criteria.map((c) => (
          <div key={c.topic} className="contents">
            <dt className="font-medium">{c.topic}</dt>
            <dd className={c.result === "misses" ? "text-bad" : c.result === "meets" ? "text-ok" : "hint"}>{RESULT[c.result]}</dd>
            <dd className="hint">{c.note}</dd>
          </div>
        ))}
      </dl>
      <p className="hint text-xs mt-1">Based only on what the posting and your approved preferences state. It does not predict interviews or offers.</p>
    </details>
  );
}
