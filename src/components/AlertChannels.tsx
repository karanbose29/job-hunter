"use client";
import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";
import { SubmitButton } from "@/components/SubmitButton";
import { followFeedAction, watchCompaniesAction, type WatchState } from "@/app/sources/actions";
import { ALERT_SECTION, ALERT_SITES, alertQuery, alertUrl, type AlertSite } from "@/lib/sources/channels";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Gurugram", "Noida", "Hyderabad", "Pune", "Chennai", "Remote"];

/** Companies and roles in, jobs out: no links to find or paste. */
export function CompanyRadar({ roles }: { roles: string }) {
  const [state, action] = useActionState<WatchState, FormData>(watchCompaniesAction, {});
  return (
    <div className="space-y-3">
      <form action={action} className="grid gap-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
        <label className="block">
          <span className="label">Companies</span>
          <input name="companies" required maxLength={600} placeholder="Razorpay, Swiggy, CRED" className="input" />
        </label>
        <label className="block">
          <span className="label">Roles</span>
          <input name="roles" maxLength={200} defaultValue={roles} placeholder="Product Manager" className="input" />
        </label>
        <SubmitButton className="btn">Find their jobs</SubmitButton>
      </form>
      <p className="hint text-sm">Up to 5 companies at a time. We look for each company&apos;s own job board and follow it for you.</p>
      <div aria-live="polite">
        {state.error && <p className="notice notice-err">{state.error}</p>}
        {state.results && (
          <ul className="divide-y divide-border">
            {state.results.map((r) => (
              <li key={r.company} className="py-2 text-sm space-y-1">
                <p className="font-medium">{r.company}</p>
                {r.found === "list" && <p className="hint">Already on Job Hunter&apos;s company list. Its jobs that match your profile arrive every morning.</p>}
                {r.found === "board" && (
                  <p>
                    Following {r.name}: {r.jobs} open {r.jobs === 1 ? "job" : "jobs"}{state.roles ? `, ${r.forRoles} for ${state.roles}` : ""}.{" "}
                    <Link className="link" href={`/sources?source=${r.sourceId}`}>See them</Link>
                    <span className="hint"> Found by name, so check it is the company you meant.</span>
                  </p>
                )}
                {r.found === "none" && (
                  <p>
                    <span className="hint">No public job board found under this name. </span>
                    <button type="button" className="link" onClick={() => alertForCompany(r.company)}>Set up a Google Alert for it</button>
                    <span className="hint"> instead.</span>
                  </p>
                )}
                {r.found === "error" && <p className="text-bad">{r.message}</p>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function Chips({ label, options, value, onPick }: { label: string; options: string[]; value: string; onPick: (v: string) => void }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o) => <button key={o} type="button" aria-pressed={o === value} className="btn" onClick={() => onPick(o === value ? "" : o)}>{o}</button>)}
    </div>
  );
}

const COMPANY_EVENT = "jh:alert-company";

/** Open the Google Alert section with the search set to one company. */
function alertForCompany(company: string) {
  const section = document.getElementById(ALERT_SECTION);
  if (section instanceof HTMLDetailsElement) section.open = true;
  window.dispatchEvent(new CustomEvent(COMPANY_EVENT, { detail: company }));
}

/** Builds the search for a Google Alert, then takes the alert's RSS link. */
export function GoogleAlertBuilder({ roles, cities }: { roles: string[]; cities: string[] }) {
  const [company, setCompany] = useState("");
  const [role, setRole] = useState(roles[0] ?? "");
  const cityOptions = [...new Set([...cities, ...CITIES])].slice(0, 12);
  const [city, setCity] = useState(cities[0] ?? "");
  const [sites, setSites] = useState<AlertSite[]>(["careers", "wellfound", "instahyre", "cutshort"]);
  const openRef = useRef<HTMLAnchorElement>(null);
  const [picks, setPicks] = useState(0);
  useEffect(() => {
    // A company with no job board of its own: any of its jobs, on the sites that list them.
    const pick = (e: Event) => {
      setCompany(String((e as CustomEvent).detail ?? "").slice(0, 80));
      setRole("");
      setCity("");
      setSites(["wellfound", "instahyre", "cutshort"]);
      setPicks((n) => n + 1);
    };
    window.addEventListener(COMPANY_EVENT, pick);
    return () => window.removeEventListener(COMPANY_EVENT, pick);
  }, []);
  useEffect(() => {
    // After each company pick, bring the Google button into view, with the paste box just below it.
    if (!picks) return;
    openRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
    openRef.current?.focus({ preventScroll: true });
  }, [picks]);
  const ready = (role.trim().length > 0 || company.length > 0) && sites.length > 0;
  const name = [company, role.trim(), city].filter(Boolean).join(", ");
  return (
    <div className="space-y-4">
      {company && (
        <p className="text-sm">
          <span className="label">Company</span> <span className="font-medium">{company}</span>{" "}
          <button type="button" className="link" onClick={() => setCompany("")}>Remove</button>
        </p>
      )}
      <div className="space-y-2">
        <label className="label" htmlFor="alert-role">Role{company && <span className="hint"> (optional)</span>}</label>
        {roles.length > 1 && <Chips label="Your roles" options={roles} value={role} onPick={setRole} />}
        <input id="alert-role" className="input" value={role} maxLength={80} placeholder="Product Manager" onChange={(e) => setRole(e.target.value)} />
      </div>
      <div className="space-y-2">
        <p className="label">City <span className="hint">(optional)</span></p>
        <Chips label="City" options={cityOptions} value={city} onPick={setCity} />
      </div>
      <div className="space-y-2">
        <p className="label">Where to look</p>
        <div role="group" aria-label="Where to look" className="flex flex-wrap gap-2">
          {ALERT_SITES.map((s) => {
            const on = sites.includes(s.id);
            return <button key={s.id} type="button" aria-pressed={on} className="btn" onClick={() => setSites(on ? sites.filter((x) => x !== s.id) : [...sites, s.id])}>{s.label}</button>;
          })}
        </div>
      </div>
      {ready
        ? <a ref={openRef} className="btn" target="_blank" rel="noopener noreferrer" href={alertUrl(alertQuery({ company, role, city, sites }))}>Open pre-filled Google Alert<span className="sr-only"> (opens in a new tab)</span></a>
        : <p className="hint text-sm">Choose a role and at least one place to look.</p>}
      <ol className="list-decimal pl-5 text-sm space-y-1">
        <li>On Google, sign in, choose <strong>Show options</strong>, set <strong>Deliver to</strong> to <strong>RSS feed</strong>, then <strong>Create Alert</strong>.</li>
        <li>Right-click the RSS icon next to the new alert (on a phone, press and hold), choose <strong>Copy link address</strong>, and paste it here.</li>
      </ol>
      <form action={followFeedAction} className="grid gap-3 md:grid-cols-[1fr_auto] md:items-end">
        <input type="hidden" name="name" value={name} />
        <label className="block">
          <span className="label">Paste Google Alert RSS link</span>
          <input name="url" type="url" required maxLength={2000} placeholder="https://www.google.com/alerts/feeds/…" className="input" spellCheck={false} autoComplete="off" />
        </label>
        <SubmitButton className="btn">Add alert</SubmitButton>
      </form>
      <p className="hint text-sm">A new alert often starts empty. Google adds job pages as it finds them, and we read it every morning.</p>
    </div>
  );
}
