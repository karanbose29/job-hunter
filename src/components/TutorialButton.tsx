"use client";
import { useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { captureEvent } from "@/lib/analytics-client";
import { minutes, TUTORIALS, type TutorialPage } from "@/lib/tutorials";

/**
 * The play icon next to a page title. It opens a pop-up player with that page's tutorial, which
 * starts at once and stops when the pop-up closes (X, Esc or a click outside). The video loads
 * only when opened, so the page itself is no slower. "Watch the full guide" plays the complete
 * guide in the same pop-up.
 */
export function TutorialButton({ page }: { page: TutorialPage }) {
  const { title, videos } = TUTORIALS[page];
  const guide = page === "dashboard" ? null : TUTORIALS.dashboard;
  const all = guide ? [...videos, ...guide.videos] : videos;
  const dialog = useRef<HTMLDialogElement>(null);
  const player = useRef<HTMLVideoElement>(null);
  const [pick, setPick] = useState(0);
  const [open, setOpen] = useState(false);
  const current = all[pick];
  const onGuide = guide !== null && pick >= videos.length;

  const play = () => { player.current?.play().catch(() => { /* autoplay blocked: the controls are there */ }); };
  const choose = (i: number) => { setPick(i); requestAnimationFrame(play); };
  const show = () => {
    setPick(0);
    setOpen(true);
    dialog.current?.showModal();
    captureEvent("tutorial_opened", { page });
    requestAnimationFrame(play);
  };
  const close = () => dialog.current?.close();

  return (
    <>
      <button type="button" className="tutorial-btn" onClick={show} aria-haspopup="dialog" aria-label={`Watch the tutorial, ${minutes(videos[0].seconds)}`}>
        <Icon name="video" size={18} />
        <span className="tutorial-tip" aria-hidden="true">Watch tutorial · {minutes(videos[0].seconds)}</span>
      </button>
      <dialog
        ref={dialog}
        className="tutorial-dialog"
        aria-labelledby={`tut-${page}`}
        onClose={() => { player.current?.pause(); setOpen(false); }}
        onClick={(e) => { if (e.target === e.currentTarget) close(); }}
      >
        <div className="tutorial-head">
          <div>
            <h2 id={`tut-${page}`}>{onGuide ? guide.title : title}</h2>
            <p className="hint m-0">About {minutes(current.seconds)}, with captions.</p>
          </div>
          <button type="button" className="tutorial-close" onClick={close} aria-label="Close"><Icon name="x" size={18} /></button>
        </div>
        {(videos.length > 1 || onGuide) && (
          <div className="tutorial-pick" role="group" aria-label="Choose a video">
            {videos.map((v, i) => (
              <button key={v.src} type="button" className="btn" aria-pressed={i === pick} onClick={() => choose(i)}>{v.label}</button>
            ))}
            {onGuide && <button type="button" className="btn" aria-pressed="true">{current.label}</button>}
          </div>
        )}
        {open && (
          <video key={current.src} ref={player} className="tutorial-video" src={current.src} poster={current.poster} controls playsInline preload="metadata">
            Your browser can&apos;t play this video. <a href={current.src} className="link">Open it on its own</a>.
          </video>
        )}
        {guide && !onGuide && (
          <div className="tutorial-foot">
            <button type="button" className="link font-medium" onClick={() => choose(videos.length)}>
              Watch the full guide ({minutes(guide.videos[0].seconds)})
            </button>
          </div>
        )}
      </dialog>
    </>
  );
}
