import { SubmitButton } from "@/components/SubmitButton";
import { deleteCvProfileAction } from "@/app/profile/actions";

/** /profile: delete every CV and the profile, to start again. Closed until opened, and needs a tick. */
export function DeleteCvProfile() {
  return (
    <details className="text-sm">
      <summary className="link cursor-pointer w-fit">Delete my CV and profile</summary>
      <form action={deleteCvProfileAction} className="mt-3 grid gap-2">
        <p className="hint m-0">This deletes:</p>
        <ul className="hint m-0 list-disc pl-5 grid gap-1">
          <li>every CV file you uploaded, and the text we read from it</li>
          <li>your profile, the draft and the approved version</li>
          <li>fit checks, and CV wording and cover letters prepared from it</li>
        </ul>
        <p className="hint m-0">
          Your jobs, applications, notes, contacts and credits stay, and your free period carries on. Hunt shows no matches until you approve a new profile. This cannot be undone.
        </p>
        <label className="flex items-start gap-2">
          <input type="checkbox" name="understand" value="yes" required className="mt-1 size-4 shrink-0" />
          <span>I understand my CV, profile and prepared documents are deleted for good.</span>
        </label>
        <SubmitButton className="btn btn-danger justify-self-start">Delete my CV and profile</SubmitButton>
      </form>
    </details>
  );
}
