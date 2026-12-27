"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, Menu, X } from "web-shared/components/ui/icons";
import { Wordmark } from "./Wordmark";

/**
 * The nav on a phone: one button that opens a full-screen menu over the page.
 * The links come from the server with the page and are drawn when it opens,
 * in sections that fold open; the two ways in wait at the bottom, where a
 * thumb is. A native dialog places the menu above the floating header
 * and keeps keyboard focus inside it without a portal.
 */
export function MobileMenu({ label, actions, children }: { label: string; actions: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (!open) return;
    const root = document.documentElement;
    const before = root.style.overflow;
    root.style.overflow = "hidden";
    const desktop = window.matchMedia("(min-width: 64rem)");
    const closeOnDesktop = () => {
      if (desktop.matches) dialog.current?.close();
    };
    desktop.addEventListener("change", closeOnDesktop);
    return () => {
      desktop.removeEventListener("change", closeOnDesktop);
      root.style.overflow = before;
    };
  }, [open]);

  return (
    <div className="lg:hidden">
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => {
          dialog.current?.showModal();
          setOpen(true);
        }}
        className="flex size-11 cursor-pointer items-center justify-center rounded-[10px] text-foreground hover:bg-neutral-100"
      >
        <Menu className="size-5" />
      </button>
      <dialog
        ref={dialog}
        aria-label={label}
        onClose={() => setOpen(false)}
        onClick={(event) => {
          if ((event.target as Element).closest("a")) event.currentTarget.close();
        }}
        className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none flex-col border-0 bg-white p-0 text-foreground open:flex backdrop:bg-white motion-safe:transition-opacity motion-safe:duration-150 starting:open:opacity-0"
      >
        <div className="flex h-[60px] shrink-0 items-center justify-between px-5 sm:px-8">
          <Wordmark />
          <button
            type="button"
            aria-label={label}
            onClick={() => dialog.current?.close()}
            className="flex size-11 cursor-pointer items-center justify-center rounded-[10px] text-foreground hover:bg-neutral-100"
          >
            <X className="size-5" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-6 sm:px-8">{children}</div>
        <div className="grid shrink-0 gap-2 border-t border-neutral-200 px-4 pb-[max(env(safe-area-inset-bottom),1rem)] pt-4 sm:grid-cols-2 sm:px-8">
          {actions}
        </div>
      </dialog>
    </div>
  );
}

/**
 * A section of the phone menu that folds open, the first one open to begin
 * with. The sections share a name, so the browser keeps one open at a time:
 * opening another folds the last one away.
 */
export function MobileSection({ title, open = false, children }: { title: string; open?: boolean; children: ReactNode }) {
  return (
    <details name="nav-section" open={open} className="group/section border-b border-border py-1">
      <summary className="flex h-14 cursor-pointer list-none items-center justify-between px-1 text-[24px] tracking-tight text-foreground [font-family:var(--tf-serif)] [&::-webkit-details-marker]:hidden">
        {title}
        <ChevronDown className="size-4 text-faint motion-safe:transition-transform duration-200 group-open/section:rotate-180" />
      </summary>
      <ul className="grid gap-0.5 pb-3">{children}</ul>
    </details>
  );
}
