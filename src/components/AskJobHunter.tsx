"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { CopyButton } from "@/components/CopyButton";
import { Icon } from "@/components/Icon";
import { LogoMark } from "@/components/Logo";
import type { Card } from "@/lib/assistant-chat";

type Message = { id: string; role: "user" | "assistant"; text: string; cards: Card[] };
type Reply = { replyText: string; cards: Card[]; quickReplies: string[] };

const CHIPS = ["What's due today?", "What's stalled?", "My watchlist", "Who do I know at"];
/** This chip needs a company, so it fills the box instead of sending. */
const NEEDS_COMPANY = "Who do I know at";
const MAX = 500;

type Loaded = { attention: number; messages: { id: string; role: "user" | "assistant"; body_text: string; structured_cards: Card[] }[] };
/** The launcher's count and the last messages. Null when they cannot be read: the launcher works without them. */
async function load(): Promise<Loaded | null> {
  try {
    const res = await fetch("/api/assistant/chat", { cache: "no-store" });
    return res.ok ? await res.json() as Loaded : null;
  } catch {
    return null;
  }
}

/**
 * Ask Job Hunter on the web: a launcher bottom-right with the number of things that need the
 * candidate, and a panel (380×560, full screen on phones) that talks to /api/assistant/chat.
 * The launcher is neutral: Blaze stays for each page's main action, and marks only the count.
 */
export function AskJobHunter() {
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState(0);
  const [messages, setMessages] = useState<Message[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLOListElement>(null);

  const apply = useCallback((data: Loaded | null, withHistory: boolean) => {
    if (!data) return;
    setCount(data.attention ?? 0);
    if (withHistory) setMessages(data.messages.map((m) => ({ id: m.id, role: m.role, text: m.body_text, cards: m.structured_cards ?? [] })));
    setLoaded(true);
  }, []);
  const refresh = (withHistory: boolean) => { void load().then((d) => apply(d, withHistory)); };

  useEffect(() => { void load().then((d) => apply(d, true)); }, [apply]);

  useEffect(() => {
    if (!open) return;
    input.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  useEffect(() => { list.current?.lastElementChild?.scrollIntoView({ block: "end" }); }, [messages, open]);

  function close() {
    setOpen(false);
    // Back to the launcher once it shows again.
    setTimeout(() => launcher.current?.focus(), 0);
  }

  async function send(question: string) {
    const q = question.replace(/\s+/g, " ").trim();
    if (!q || busy) return;
    setBusy(true);
    setError(null);
    setText("");
    setMessages((m) => [...m, { id: `u-${Date.now()}`, role: "user", text: q, cards: [] }]);
    try {
      const res = await fetch("/api/assistant/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: q }) });
      const data = await res.json().catch(() => ({})) as Partial<Reply> & { error?: string };
      if (!res.ok || !data.replyText) throw new Error(data.error ?? "Something went wrong. Try again.");
      setMessages((m) => [...m, { id: `a-${Date.now()}`, role: "assistant", text: data.replyText!, cards: data.cards ?? [] }]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
      input.current?.focus();
    }
  }

  function chip(c: string) {
    if (c === NEEDS_COMPANY) {
      setText(`${c} `);
      input.current?.focus();
      return;
    }
    void send(c);
  }

  const onSubmit = (e: FormEvent) => { e.preventDefault(); void send(text); };

  if (!open) {
    return (
      <button ref={launcher} type="button" onClick={() => { setOpen(true); refresh(false); }}
        aria-label={count ? `Ask Job Hunter, ${count} ${count === 1 ? "thing needs" : "things need"} you` : "Ask Job Hunter"}
        className="ask-launcher fixed bottom-4 right-4 z-40 grid h-14 w-14 place-items-center rounded-full bg-foreground shadow-[0_4px_16px_var(--shadow)] hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent print:hidden">
        <LogoMark size={30} />
        {count > 0 && (
          <span aria-hidden="true" className="absolute -right-1 -top-1 grid min-w-6 h-6 place-items-center rounded-full border-2 border-background bg-[var(--brand)] px-1 text-xs font-semibold text-[var(--on-brand)]">
            {count > 99 ? "99+" : count}
          </span>
        )}
      </button>
    );
  }

  return (
    <section role="dialog" aria-label="Ask Job Hunter"
      className="fixed inset-0 z-50 flex flex-col bg-background sm:inset-auto sm:bottom-4 sm:right-4 sm:h-[560px] sm:max-h-[calc(100dvh-2rem)] sm:w-[380px] sm:rounded-xl sm:border sm:border-border sm:shadow-[0_8px_32px_var(--shadow)] print:hidden">
      <header className="flex items-center gap-2 border-b border-border px-3 py-2">
        <LogoMark size={24} />
        <h2 className="flex-1 text-base font-semibold">Ask Job Hunter</h2>
        <Link href="/account#channels" onClick={() => setOpen(false)} className="link text-sm">Telegram</Link>
        <button type="button" onClick={close} aria-label="Close" className="grid h-9 w-9 place-items-center rounded-md hover:bg-soft"><Icon name="x" size={18} /></button>
      </header>

      <ol ref={list} aria-live="polite" className="flex-1 space-y-3 overflow-y-auto px-3 py-3">
        {loaded && messages.length === 0 && (
          <li className="hint">Ask what&apos;s due today, what&apos;s stalled, about your watchlist, or who you know at a company. Answers come from your own board.</li>
        )}
        {messages.map((m) => (
          <li key={m.id} className={m.role === "user" ? "flex justify-end" : ""}>
            {m.role === "user" ? (
              <p className="max-w-[85%] whitespace-pre-wrap rounded-lg bg-soft px-3 py-2 text-sm">{m.text}</p>
            ) : (
              <div className="max-w-[95%] space-y-2">
                <p className="whitespace-pre-wrap text-sm">{m.text}</p>
                {m.cards.length > 0 && (
                  <ul className="divide-y divide-border rounded-lg border border-border">
                    {m.cards.map((c, i) => <CardRow key={i} card={c} onOpen={() => setOpen(false)} />)}
                  </ul>
                )}
              </div>
            )}
          </li>
        ))}
        {busy && <li className="hint">Working…</li>}
      </ol>

      <div className="border-t border-border px-3 pb-3 pt-2 space-y-2">
        {error && <p className="notice notice-err text-sm" role="alert">{error}</p>}
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Shortcuts">
          {CHIPS.map((c) => <button key={c} type="button" className="chip" onClick={() => chip(c)} disabled={busy}>{c === NEEDS_COMPANY ? `${c}…` : c}</button>)}
        </div>
        <form onSubmit={onSubmit} className="flex gap-2">
          <label htmlFor="ask-jh" className="sr-only">Ask Job Hunter</label>
          <input id="ask-jh" ref={input} value={text} onChange={(e) => setText(e.target.value)} maxLength={MAX} autoComplete="off"
            placeholder="Ask about your search" className="input flex-1" />
          <button type="submit" className="btn" disabled={busy || !text.trim()} aria-label="Send"><Icon name="send" size={18} /></button>
        </form>
      </div>
    </section>
  );
}

function CardRow({ card, onOpen }: { card: Card; onOpen: () => void }) {
  const title = card.kind === "contact" ? card.name : card.kind === "job" ? `${card.title}, ${card.company}` : card.title;
  const draft = card.kind === "job" ? undefined : card.draft;
  return (
    <li className="space-y-0.5 px-3 py-2 text-sm">
      {card.kind === "step" && card.urgent && <p className="text-xs font-semibold text-bad">Urgent</p>}
      <p className="font-semibold leading-snug">{title}</p>
      <p className="hint line-clamp-2">{card.detail}</p>
      <p className="flex gap-3 pt-0.5">
        <Link href={card.href} onClick={onOpen} className="link">Open</Link>
        {draft && <CopyButton text={draft} label="Copy draft" className="text-accent underline" />}
      </p>
    </li>
  );
}
