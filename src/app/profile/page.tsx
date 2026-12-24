import Link from "next/link";
import { approvedRoleTitles } from "@/lib/services/role-bank";
import { MoreRoles } from "@/components/profile/MoreRoles";
import { CvUpload } from "@/components/CvUpload";
import { Flash } from "@/components/Flash";
import { ProfileEditor } from "@/components/profile/ProfileEditor";
import { SkillsSection } from "@/components/profile/Skills";
import { cvTextOf } from "@/lib/skills";
import { rolesFor } from "@/lib/fit/match";
import { LookingFor } from "@/components/profile/LookingFor";
import { EducationView, ExperienceView, SectionHead } from "@/components/profile/ProfileView";
import { ImproveCv } from "@/components/profile/ImproveCv";
import { hostedCopy, hostedEnabled } from "@/lib/ai/hosted";
import { engineName } from "@/lib/ai/providers";
import { requireUser } from "@/lib/auth";
import { sectionOf } from "@/lib/profile-display";
import { getProfileState } from "@/lib/services/profile";
import { currentRole, matchedPostings, missingKeywords } from "@/lib/services/cv-improve";
import { currentEngine, getHostedQuota } from "@/lib/services/hunt";
import { loadReaderRules } from "@/lib/services/learning-rules";
import { sourcesEnabled } from "@/lib/services/sources";
import { listSortRules } from "@/lib/services/sort-rules";
import { SortedLower } from "@/components/profile/SortedLower";
import { DeleteCvProfile } from "@/components/profile/DeleteCvProfile";
import { readAgainOffer } from "@/lib/services/cv-read-again";
import { discardDraftAction, manualDraftAction, saveDraftAction, saveDraftQuietAction, uploadCvAction } from "./actions";
import { TutorialButton } from "@/components/TutorialButton";

function ReplaceCv({ on, hasApproved }: { on: "draft" | "approved"; hasApproved: boolean }) {
  return (
    <details className="text-sm">
      <summary className="link cursor-pointer w-fit">Upload a different CV</summary>
      <form action={uploadCvAction} className="mt-3 grid gap-2">
        <p className="hint m-0">
          {on === "approved"
            ? "This makes a new draft for you to check. Your approved profile stays in use until you approve the new one."
            : hasApproved ? "This replaces your current draft. Your approved profile stays until you approve a new one." : "This replaces your current draft."}
        </p>
        <CvUpload compact />
        <p className="hint m-0">Hard to read, or out of shape? <Link href="/profile/build" className="link">Rebuild your CV</Link> from it instead.</p>
      </form>
    </details>
  );
}

// Improve CV waits for an AI reply, which may be tried again if the provider is overloaded.
export const maxDuration = 120;

export default async function ProfilePage({ searchParams }: PageProps<"/profile">) {
  const sp = await searchParams;
  const { supabase, user } = await requireUser();
  const [{ draft, approved }, moreRoles] = await Promise.all([getProfileState({ supabase, userId: user.id }), approvedRoleTitles({ supabase })]);

  const c = { supabase, userId: user.id };
  // Who would find skills: the same AI as Improve CV, named as the page names it.
  const aiFor = (engine: Awaited<ReturnType<typeof currentEngine>>, hosted: { agreed: boolean } | null) => engine && {
    name: `${engine.kind === "hosted" ? "Job Hunter's AI" : "your own AI key"} (${engine.kind === "hosted" ? hostedCopy(engine).name : engineName(engine.provider, engine.model)})`,
    hosted: engine.kind === "hosted", ask: !hosted?.agreed,
  };

  if (draft) {
    const [engine, hosted, rules, offer] = await Promise.all([currentEngine(c), hostedEnabled().then((on) => (on ? getHostedQuota(c) : null)), loadReaderRules(supabase),
      // An extra: if it cannot be worked out, the draft is shown without it.
      readAgainOffer(c, draft).catch((e) => { console.error("[read again offer]", e instanceof Error ? e.message.slice(0, 120) : "unknown"); return null; })]);
    return (
      <section className="profile-page" aria-label="Your profile">
        <Flash ok={sp.ok} err={sp.err} />
        <MoreRoles titles={moreRoles}>
        <ProfileEditor
          // A new draft (after an upload or a save) starts the editor fresh.
          key={`${draft.id}-${draft.version}-${sp.ok ?? ""}`}
          data={draft.data} prefs={draft.preferences} warnings={draft.warnings} version={draft.version}
          fromCv={!!draft.source_cv_id} hasApproved={!!approved}
          action={saveDraftAction}
          quietSave={saveDraftQuietAction}
          discardAction={discardDraftAction}
          replaceCv={<ReplaceCv on="draft" hasApproved={!!approved} />}
          skillAi={aiFor(engine, hosted)}
          skillRules={rules.skills}
          readAgain={offer && { ask: !hosted?.agreed, edited: offer.edited }}
        />
        </MoreRoles>
        <div className="mt-8 border-t border-border pt-4"><DeleteCvProfile /></div>
      </section>
    );
  }

  if (approved) {
    const d = approved.data;
    const roles = rolesFor(approved.preferences, d);
    const [engine, postings, hosted, rules, readerRules] = await Promise.all([currentEngine(c), matchedPostings(c), hostedEnabled().then((on) => (on ? getHostedQuota(c) : null)), listSortRules(c).catch(() => null), loadReaderRules(supabase)]);
    const of = (s: ReturnType<typeof sectionOf>) => d.facts.filter((f) => sectionOf(f.kind) === s);
    return (
      <section className="profile-page" aria-label="Your profile">
        <Flash ok={sp.ok} err={sp.err} />
        <div className="grid gap-8 min-[960px]:grid-cols-[minmax(0,1fr)_280px] min-[960px]:gap-10">
          <div className="min-w-0 grid gap-4 content-start">
          <ImproveCv
            keywords={missingKeywords(d, postings, `${roles} ${d.headline}`)} current={currentRole(d)} target={roles.slice(0, 200)}
            ai={aiFor(engine, hosted)}
            ask={!hosted?.agreed}
          />
          <MoreRoles titles={moreRoles}><LookingFor prefs={approved.preferences} findJobs={sourcesEnabled()} /></MoreRoles>
          {rules && <SortedLower rules={rules} />}
          <SkillsSection skills={d.skills} lines={of("skills")} cvText={cvTextOf(d)} work={`${roles} ${d.headline}`} ai={aiFor(engine, hosted)} rules={readerRules.skills} />
          <div className="profile-sheet min-w-0">
            <div className="py-5">
              <p className="hint m-0">
                Approved version {approved.version}, {new Date(approved.approved_at ?? approved.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
              </p>
              <div className="page-title mt-0.5"><h1 className="text-[26px] leading-tight break-words">{d.full_name}</h1><TutorialButton page="profile" /></div>
              {d.headline && <p className="m-0 text-base">{d.headline}</p>}
              <div className="flex flex-wrap gap-x-5 gap-y-1 mt-2 text-sm text-muted">
                {d.location && <span>{d.location}</span>}
                <span>{d.years_experience !== null ? `${d.years_experience} years` : "Years of experience not set"}</span>
                {d.email && <span className="break-all">{d.email}</span>}
                {d.phone && <span>{d.phone}</span>}
              </div>
            </div>
            {of("summary").length > 0 && (
              <section className="profile-sec" aria-labelledby="h-summary">
                <SectionHead id="h-summary" title="Summary" />
                {of("summary").map((f) => <p key={f.id} className="m-0">{f.text}</p>)}
              </section>
            )}
            <section className="profile-sec" aria-labelledby="h-experience">
              <SectionHead id="h-experience" title="Experience" />
              <ExperienceView facts={of("experience")} />
            </section>
            <section className="profile-sec" aria-labelledby="h-education">
              <SectionHead id="h-education" title="Education and certifications" />
              <EducationView facts={of("education")} />
            </section>
          </div>
          </div>
          <aside aria-label="About this version" className="grid gap-3 self-start order-first min-[960px]:order-none min-[960px]:sticky min-[960px]:top-4">
            <h2 className="text-[15px] font-semibold">Approved</h2>
            <p className="hint m-0">This is what Job Hunter and your AI app may use. Change what you are looking for and your skills directly. Editing anything else creates a new version; this one stays as it is until you approve the new one.</p>
            <form action={manualDraftAction}><button className="btn">Edit (creates a new version)</button></form>
            <ReplaceCv on="approved" hasApproved />
            <DeleteCvProfile />
          </aside>
        </div>
      </section>
    );
  }

  return (
    <section className="profile-page max-w-4xl" aria-label="Your profile">
      <Flash ok={sp.ok} err={sp.err} />
      <div className="profile-sheet">
        <div className="py-5">
          <div className="page-title"><h1 className="text-[26px] leading-tight">Your profile</h1><TutorialButton page="profile" /></div>
          <p className="m-0 text-muted">Start with your CV. You check everything before it is used.</p>
        </div>
        <div className="grid gap-4 grid-cols-[repeat(auto-fit,minmax(260px,1fr))] pb-6">
          <form action={uploadCvAction} className="border border-border/60 rounded-lg p-4 grid gap-3 content-start">
            <h2 className="text-base font-semibold">Upload your CV</h2>
            <CvUpload />
            <p className="hint m-0">Your file is stored privately. We read the text to draft your profile; you review everything before it is used.</p>
          </form>
          <form action={manualDraftAction} className="border border-border/60 rounded-lg p-4 grid gap-3 content-start">
            <h2 className="text-base font-semibold">Or fill it in yourself</h2>
            <p className="hint m-0">No CV handy, or it is a scanned image? Type your profile instead.</p>
            <button className="btn justify-self-start">Fill in by hand</button>
          </form>
          <div className="border border-border/60 rounded-lg p-4 grid gap-3 content-start">
            <h2 className="text-base font-semibold">No CV, or a poor one?</h2>
            <p className="hint m-0">Answer five questions or paste your LinkedIn profile, and get a clean CV in Word.</p>
            <Link href="/profile/build" className="btn justify-self-start">Build my CV</Link>
          </div>
        </div>
      </div>
    </section>
  );
}
