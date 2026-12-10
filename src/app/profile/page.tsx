import { Flash } from "@/components/Flash";
import { requireUser } from "@/lib/auth";
import { FACT_KINDS, type Preferences, type ProfileData } from "@/lib/profile";
import { getProfileState } from "@/lib/services/profile";
import { manualDraftAction, saveDraftAction, uploadCvAction } from "./actions";

const KIND_LABEL: Record<string, string> = {
  experience: "Experience", achievement: "Achievement", education: "Education",
  certification: "Certification", skill: "Skill", summary: "Summary",
};

function UploadForm({ compact }: { compact?: boolean }) {
  return (
    <form action={uploadCvAction} className={compact ? "flex flex-wrap items-end gap-2" : "card space-y-3"}>
      {!compact && <h2>Upload your CV</h2>}
      <div>
        <label htmlFor="cv" className="label">CV file (PDF or Word .docx, up to 5 MB)</label>
        <input id="cv" name="cv" type="file" required accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" />
      </div>
      <button className="btn btn-primary">Upload and read CV</button>
      {!compact && <p className="hint">Your file is stored privately. We read the text to draft your profile; you review everything before it is used.</p>}
    </form>
  );
}

function Editor({ data, prefs, warnings }: { data: ProfileData; prefs: Preferences; warnings: string[] }) {
  return (
    <form action={saveDraftAction} className="space-y-5">
      {warnings.length > 0 && (
        <ul className="notice notice-warn list-disc pl-6 space-y-1" aria-label="Things to check">
          {warnings.map((w) => <li key={w}>{w}</li>)}
        </ul>
      )}
      <div className="card grid gap-3 sm:grid-cols-2">
        <h2 className="sm:col-span-2">About you</h2>
        {([
          ["full_name", "Full name", data.full_name],
          ["headline", "Headline (e.g. Product Manager, B2B SaaS)", data.headline],
          ["email", "Email (optional)", data.email],
          ["phone", "Phone (optional)", data.phone],
          ["location", "Current city", data.location],
        ] as const).map(([name, label, value]) => (
          <div key={name}>
            <label htmlFor={name} className="label">{label}</label>
            <input id={name} name={name} defaultValue={value} className="input" />
          </div>
        ))}
        <div>
          <label htmlFor="years_experience" className="label">Years of experience</label>
          <input id="years_experience" name="years_experience" type="number" min={0} max={60} step={0.5}
            defaultValue={data.years_experience ?? ""} className="input" />
          <p className="hint">Leave blank if you are not sure.</p>
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="skills" className="label">Skills (comma or one per line)</label>
          <textarea id="skills" name="skills" defaultValue={data.skills.join(", ")} className="textarea" />
        </div>
      </div>

      <div className="card space-y-3">
        <h2>Your facts</h2>
        <p className="hint">These are the only statements Job Hunter and your AI app may use when preparing applications. Keep each one true and specific.</p>
        <input type="hidden" name="fact_count" value={data.facts.length} />
        {data.facts.map((f, i) => (
          <div key={f.id} className="grid gap-2 sm:grid-cols-[9rem_1fr_auto] items-start border-t border-border pt-3">
            <div>
              <label htmlFor={`fact_kind_${i}`} className="sr-only">Type of fact {f.id}</label>
              <select id={`fact_kind_${i}`} name={`fact_kind_${i}`} defaultValue={f.kind} className="select">
                {FACT_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor={`fact_text_${i}`} className="sr-only">Fact {f.id}</label>
              <textarea id={`fact_text_${i}`} name={`fact_text_${i}`} defaultValue={f.text} className="textarea" style={{ minHeight: "3rem" }} />
            </div>
            <label className="flex items-center gap-1 text-sm whitespace-nowrap">
              <input type="checkbox" name={`fact_remove_${i}`} /> Remove
            </label>
          </div>
        ))}
        <div className="border-t border-border pt-3 grid gap-2 sm:grid-cols-[9rem_1fr]">
          <div>
            <label htmlFor="new_fact_kind" className="label">Add as</label>
            <select id="new_fact_kind" name="new_fact_kind" defaultValue="experience" className="select">
              {FACT_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="new_facts" className="label">New facts (one per line)</label>
            <textarea id="new_facts" name="new_facts" className="textarea" placeholder="Product Manager, Acme Fintech, Bengaluru, Jan 2021 – Present" />
          </div>
        </div>
      </div>

      <div className="card grid gap-3 sm:grid-cols-2">
        <h2 className="sm:col-span-2">What you are looking for</h2>
        <div>
          <label htmlFor="desired_roles" className="label">Roles you want</label>
          <input id="desired_roles" name="desired_roles" defaultValue={prefs.desired_roles} className="input" />
        </div>
        <div>
          <label htmlFor="locations" className="label">Preferred locations</label>
          <input id="locations" name="locations" defaultValue={prefs.locations} className="input" placeholder="Bengaluru, Remote (India)" />
        </div>
        <div>
          <label htmlFor="work_arrangement" className="label">Work arrangement</label>
          <select id="work_arrangement" name="work_arrangement" defaultValue={prefs.work_arrangement} className="select">
            <option value="">Not specified</option><option value="onsite">On-site</option>
            <option value="hybrid">Hybrid</option><option value="remote">Remote</option><option value="any">Any</option>
          </select>
        </div>
        <div>
          <label htmlFor="salary_preference" className="label">Expected salary (optional)</label>
          <input id="salary_preference" name="salary_preference" defaultValue={prefs.salary_preference} className="input" placeholder="e.g. ₹30–35 LPA" />
        </div>
        <div>
          <label htmlFor="notice_period" className="label">Notice period (optional)</label>
          <input id="notice_period" name="notice_period" defaultValue={prefs.notice_period} className="input" placeholder="e.g. 60 days" />
        </div>
      </div>

      <div className="flex gap-2">
        <button name="intent" value="save" className="btn">Save draft</button>
        <button name="intent" value="approve" className="btn btn-primary">Approve profile</button>
      </div>
    </form>
  );
}

export default async function ProfilePage({ searchParams }: PageProps<"/profile">) {
  const sp = await searchParams;
  const { supabase, user } = await requireUser();
  const { draft, approved } = await getProfileState({ supabase, userId: user.id });

  return (
    <section className="space-y-5 max-w-4xl">
      <h1>Profile</h1>
      <Flash ok={sp.ok} err={sp.err} />

      {!draft && !approved && (
        <div className="grid gap-4 sm:grid-cols-2">
          <UploadForm />
          <form action={manualDraftAction} className="card space-y-3">
            <h2>Or fill it in yourself</h2>
            <p className="hint">No CV handy, or it is a scanned image? Type your profile instead.</p>
            <button className="btn">Fill in by hand</button>
          </form>
        </div>
      )}

      {draft && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p><span className="pill">Draft v{draft.version}</span> Review every field. Nothing is used until you approve it.</p>
            <UploadForm compact />
          </div>
          <Editor data={draft.data} prefs={draft.preferences} warnings={draft.warnings} />
        </>
      )}

      {!draft && approved && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <span className="pill">Approved v{approved.version}</span>
            <span className="hint">Approved {new Date(approved.approved_at ?? approved.created_at).toLocaleDateString("en-IN")}</span>
            <form action={manualDraftAction}><button className="btn">Edit (creates a new version)</button></form>
          </div>
          <div className="card space-y-2">
            <h2>{approved.data.full_name}</h2>
            <p>{approved.data.headline}</p>
            <p className="hint">
              {[approved.data.location, approved.data.years_experience !== null ? `${approved.data.years_experience} years` : "Years of experience not set"].filter(Boolean).join(" · ")}
            </p>
            {approved.data.skills.length > 0 && <p><strong>Skills:</strong> {approved.data.skills.join(", ")}</p>}
          </div>
          <div className="card">
            <h2 className="mb-2">Facts</h2>
            <ul className="space-y-1">
              {approved.data.facts.map((f) => (
                <li key={f.id}><span className="pill mr-2">{f.id} · {KIND_LABEL[f.kind]}</span>{f.text}</li>
              ))}
            </ul>
          </div>
          <UploadForm compact />
        </div>
      )}
    </section>
  );
}
