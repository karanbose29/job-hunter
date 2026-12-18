"use client";
import { useActionState } from "react";
import { SubmitButton } from "@/components/SubmitButton";
import { connectTelegramAction, dailyBriefAction, disconnectTelegramAction, type ConnectState } from "@/app/account/channel-actions";
import type { MessagingLink } from "@/lib/services/messaging";

/** Settings › Chat apps: link Telegram with a one-time link, the daily briefing switch, and WhatsApp to come. */
export function TelegramChannel({ link, available }: { link: MessagingLink | null; available: boolean }) {
  const [state, connect] = useActionState<ConnectState, FormData>(connectTelegramAction, {});
  const connected = !!link?.connected_at;
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <p><strong>Telegram</strong>{" "}<span className="hint">{connected ? `Connected ${new Date(link!.connected_at!).toLocaleDateString("en-IN", { day: "numeric", month: "long" })}` : "Not connected"}</span></p>
        {!available && <p className="hint">Coming soon.</p>}
        {available && !connected && (
          <form action={connect} className="space-y-2">
            <p className="hint">Connect, then tap the link on your phone. Telegram opens the Job Hunter bot and links this account.</p>
            {!state.link && <SubmitButton className="btn">Connect Telegram</SubmitButton>}
            <div aria-live="polite">
              {state.error && <p className="notice notice-err">{state.error}</p>}
              {state.link && (
                <p className="space-y-1">
                  <a href={state.link} target="_blank" rel="noopener noreferrer" className="btn">Open Telegram</a>
                  <span className="hint block">Works once, for 15 minutes. Press Start in Telegram to finish.</span>
                </p>
              )}
            </div>
          </form>
        )}
        {connected && (
          <div className="space-y-3">
            <form action={dailyBriefAction} className="flex flex-wrap items-center gap-3">
              <input type="hidden" name="on" value={link!.daily_brief_enabled ? "0" : "1"} />
              <p className="flex-1 min-w-48">
                <strong>Daily briefing</strong>{" "}
                <span className="hint">{link!.daily_brief_enabled ? "On. Today's list at 9 am, only when something needs you." : "Off."}</span>
              </p>
              <SubmitButton className="btn">{link!.daily_brief_enabled ? "Turn off" : "Turn on"}</SubmitButton>
            </form>
            <form action={disconnectTelegramAction}>
              <SubmitButton className="btn btn-danger">Disconnect</SubmitButton>
            </form>
          </div>
        )}
      </div>
      <p><strong>WhatsApp</strong>{" "}<span className="hint">Coming soon (Pro)</span></p>
    </div>
  );
}
