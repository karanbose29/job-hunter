import { CopyButton } from "@/components/CopyButton";
import { inviteMessage } from "@/lib/insiders";
import type { InviteState } from "@/lib/services/friend-invites";

/** "Invite friends" on Settings: the candidate's link, how to share it, and how their invites stand. */
export function InviteFriends({ link, state }: { link: string; state: InviteState }) {
  const left = Math.max(0, state.cap - state.paid);
  const message = inviteMessage(link, state.runs);
  return (
    <section id="invite" aria-labelledby="invite-h" className="set-tile scroll-mt-4">
      <details data-hash-open>
      <summary>
        <span className="set-tag">{state.runs} extra runs each</span>
        <strong id="invite-h" className="set-name">Invite friends</strong>
        <span className="hint">{state.paid} of {state.cap} friends counted.</span>
        <span className="set-go" aria-hidden="true">Get your link</span>
      </summary>
      <div className="space-y-3 mt-3">
      <p className="text-sm">
        Share your link. When a friend signs up with it and approves their profile, you each get <strong>{state.runs} extra AI runs</strong>, kept until you use them.
        This counts for up to {state.cap} friends.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="invite-link">Your invite link</label>
        <input id="invite-link" className="input flex-1 min-w-56" readOnly value={link} />
        <CopyButton text={link} label="Copy link" />
        <a className="btn" href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer">
          Share on WhatsApp<span className="sr-only"> (opens WhatsApp)</span>
        </a>
      </div>
      <p className="text-sm" aria-live="polite">
        <strong>{state.paid} of {state.cap}</strong> friends counted{state.paid > 0 && <>, {state.paid * state.runs} extra runs earned</>}.
        {state.waiting > 0 && <> {state.waiting} {state.waiting === 1 ? "friend has" : "friends have"} signed up and not approved a profile yet.</>}
        {state.checking > 0 && <> {state.checking} {state.checking === 1 ? "is" : "are"} being checked by Job Hunter.</>}
        {left === 0 && <> You have reached the limit; friends can still join with your link.</>}
      </p>
      <p className="fine">
        Each friend must be a different person with their own CV. A profile that matches yours, or another friend&apos;s, is checked before anything is given.
        Your friends never see your details, and you see only these counts.
      </p>
      </div>
      </details>
    </section>
  );
}
