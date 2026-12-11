import type { Fact, Preferences } from "@/lib/profile";
import { groupExperience, splitRoleLine, splitTrailingDates } from "@/lib/profile-display";

/** Read-only pieces of the profile, laid out like a CV. Used for the approved profile and for draft sections not being edited. */

type F = Pick<Fact, "kind" | "text">;

export const WORK_LABEL: Record<Preferences["work_arrangement"], string> = {
  "": "", onsite: "On-site", hybrid: "Hybrid", remote: "Remote", any: "Any",
};

export function SectionHead({ id, title, action }: { id: string; title: string; action?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 mb-1.5">
      <h2 id={id} className="text-[15px] font-semibold">{title}</h2>
      {action}
    </div>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-muted m-0">{children}</p>;
}

export function ExperienceView({ facts }: { facts: F[] }) {
  const groups = groupExperience(facts);
  if (groups.length === 0) return <Empty>No roles yet.</Empty>;
  return (
    <>
      {groups.every((g) => !g.head) && (
        <p className="hint mb-2">We couldn&apos;t match these lines to roles, so they are shown as written. Add the role each one belongs to.</p>
      )}
      {groups.map((g, i) => {
        const r = g.head ? splitRoleLine(g.head.text) : null;
        return (
          <div key={i} className="profile-row profile-role py-3">
            <span className="profile-date">{r?.dates}</span>
            <div className="min-w-0">
              {r && <p className="m-0 font-semibold break-words">{r.title}</p>}
              {r?.where && <p className="m-0 text-sm text-muted break-words">{r.where}</p>}
              {g.lines.length > 0 && (
                <ul className="list-disc pl-[18px] mt-1.5 grid gap-1">
                  {g.lines.map((l, j) => <li key={j} className="break-words">{l.text}</li>)}
                </ul>
              )}
            </div>
          </div>
        );
      })}
    </>
  );
}

export function EducationView({ facts }: { facts: F[] }) {
  if (facts.length === 0) return <Empty>Nothing added.</Empty>;
  return (
    <>
      {facts.map((f, i) => {
        const e = splitTrailingDates(f.text);
        return (
          <div key={i} className="profile-row py-1.5">
            <span className="profile-date">{e.dates}</span>
            <span className="break-words">{e.text}</span>
          </div>
        );
      })}
    </>
  );
}

export function SkillsView({ skills, lines }: { skills: string[]; lines: F[] }) {
  return (
    <>
      {skills.length > 0
        ? <ul className="flex flex-wrap gap-1.5 mt-1.5 p-0 list-none">{skills.map((s) => <li key={s} className="text-[13px] px-2 py-px border border-border rounded">{s}</li>)}</ul>
        : <Empty>No skills yet.</Empty>}
      {lines.length > 0 && <ul className="list-disc pl-[18px] mt-2 grid gap-1">{lines.map((l, i) => <li key={i}>{l.text}</li>)}</ul>}
    </>
  );
}

export function PrefsView({ prefs }: { prefs: Preferences }) {
  const rows: [string, string][] = [
    ["Roles", prefs.desired_roles], ["Locations", prefs.locations], ["Work arrangement", WORK_LABEL[prefs.work_arrangement]],
    ["Expected salary", prefs.salary_preference], ["Notice period", prefs.notice_period],
  ];
  return (
    <dl className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-3 mt-1.5">
      {rows.map(([k, v]) => (
        <div key={k}><dt className="text-[13px] text-muted">{k}</dt><dd className="m-0 break-words">{v || <span className="text-muted">Not set</span>}</dd></div>
      ))}
    </dl>
  );
}
