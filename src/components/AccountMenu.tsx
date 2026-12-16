"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Fragment, useEffect, useRef, useState } from "react";
import { Icon, type IconName } from "@/components/Icon";
import { ThemeSwitch } from "@/components/ThemeSwitch";

type MenuLink = { href: string; label: string; icon: IconName };

/** In groups, most used first: daily setup, things to take away, then history and settings. */
const GROUPS: MenuLink[][] = [
  [
    { href: "/dashboard", label: "Dashboard", icon: "home" },
    { href: "/profile", label: "Profile", icon: "user" },
    { href: "/alerts", label: "Job alerts", icon: "bell" },
  ],
  [
    // A file download, not a page: a plain link, so the current page stays. With no approved profile
    // yet, /cv sends the person to the profile page instead.
    { href: "/cv", label: "Download CV", icon: "download" },
    { href: "/answers", label: "Saved answers", icon: "message" },
    { href: "/share", label: "Save jobs", icon: "share" },
    { href: "/extension", label: "Chrome extension", icon: "device" },
  ],
  [
    { href: "/track/closed", label: "Closed jobs", icon: "archive" },
    { href: "/account", label: "Settings", icon: "settings" },
  ],
];

/**
 * The account menu at the top right: the person's initials open a menu with their own pages, the
 * light and dark switch, and sign out. Follows the menu button pattern: arrow keys, Home and End move
 * between items, Escape closes and returns focus to the button, Tab closes and moves on.
 */
export function AccountMenu({ initials, name, email, signOut }: {
  initials: string;
  name: string;
  email: string;
  signOut: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const focusOnOpen = useRef<"first" | "last">("first");
  const pathname = usePathname();

  const items = () => [...(menu.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];
  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  };
  const show = (where: "first" | "last") => {
    focusOnOpen.current = where;
    setOpen(true);
  };

  // Close when the page changes (a menu link was followed).
  const [shownFor, setShownFor] = useState(pathname);
  if (shownFor !== pathname) {
    setShownFor(pathname);
    setOpen(false);
  }

  useEffect(() => {
    if (!open) return;
    const list = items();
    (focusOnOpen.current === "last" ? list.at(-1) : list[0])?.focus();
    const outside = (e: PointerEvent) => {
      if (!menu.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  function onMenuKey(e: React.KeyboardEvent) {
    const list = items();
    const i = list.indexOf(document.activeElement as HTMLElement);
    const go = (n: number) => { e.preventDefault(); list[(n + list.length) % list.length]?.focus(); };
    if (e.key === "ArrowDown") go(i + 1);
    else if (e.key === "ArrowUp") go(i - 1);
    // Left and right feel natural along the row of theme icons.
    else if (e.key === "ArrowRight") go(i + 1);
    else if (e.key === "ArrowLeft") go(i - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(list.length - 1);
    else if (e.key === "Escape") { e.preventDefault(); close(true); }
    else if (e.key === "Tab") close(false);
  }

  const item = "flex w-full items-center gap-2.5 min-h-9 px-2.5 rounded-md text-left text-sm hover:bg-soft focus-visible:bg-soft focus-visible:outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--accent)]";

  const sep = "h-px bg-[var(--line)] my-1 mx-1";

  const link = (l: MenuLink) => {
    const inside = <><Icon name={l.icon} size={16} className="text-secondary" />{l.label}</>;
    return l.href === "/cv"
      ? <a key={l.href} href={l.href} role="menuitem" className={item} onClick={() => setOpen(false)}>{inside}</a>
      : <Link key={l.href} href={l.href} role="menuitem" className={item} aria-current={pathname === l.href ? "page" : undefined}>{inside}</Link>;
  };

  return (
    <div className="relative ml-auto">
      <button
        ref={button}
        type="button"
        id="account-menu-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls="account-menu"
        aria-label="Your profile and account"
        className={`inline-flex items-center gap-1.5 min-h-10 rounded-full border bg-surface py-[3px] pl-[3px] pr-[3px] sm:pr-2.5 cursor-pointer ${open ? "border-border-strong" : "border-border"}`}
        onClick={() => (open ? close(false) : show("first"))}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); show("first"); }
          if (e.key === "ArrowUp") { e.preventDefault(); show("last"); }
        }}
      >
        <span aria-hidden="true" className="grid place-items-center size-8 rounded-full bg-soft text-[13px] font-semibold">{initials}</span>
        <Icon name="chevronDown" size={14} className="hidden sm:block text-muted" />
      </button>
      {open && (
        <div
          ref={menu}
          id="account-menu"
          role="menu"
          aria-labelledby="account-menu-button"
          onKeyDown={onMenuKey}
          className="fade-in absolute right-0 top-[calc(100%+8px)] z-30 w-[min(240px,calc(100vw-24px))] sm:w-[min(256px,calc(100vw-24px))] max-h-[calc(100dvh-64px)] overflow-y-auto rounded-[10px] border border-border bg-surface p-1 shadow-[0_8px_24px_var(--shadow)]"
        >
          <div className="px-2.5 py-2 border-b border-[var(--line)] mb-1">
            {name && <p className="m-0 text-sm leading-5 font-semibold break-words">{name}</p>}
            <p className="m-0 text-xs leading-4 text-muted break-all">{email}</p>
          </div>
          {GROUPS.map((group, i) => (
            <Fragment key={i}>
              {i > 0 && <div role="separator" className={sep} />}
              {group.map(link)}
            </Fragment>
          ))}
          <div role="separator" className={sep} />
          <ThemeSwitch />
          <div role="separator" className={sep} />
          <form action={signOut}>
            <button type="submit" role="menuitem" className={`${item} cursor-pointer`}><Icon name="signOut" size={16} className="text-secondary" />Sign out</button>
          </form>
        </div>
      )}
    </div>
  );
}
