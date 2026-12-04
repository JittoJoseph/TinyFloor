"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { ArrowLeft } from "web-shared/components/ui/icons";
import { Link } from "@/lib/i18n/navigation";
import { Logo } from "web-shared/components/app/Logo";
import { cn } from "web-shared/lib/utils";
import { useSitePage } from "@/lib/links";

/**
 * Every door, and signing in: the same plain page, with TinyFloor at the top
 * and a way back, and in the middle one card: the place (an EntryHeader) at
 * its top, what the door asks under a hairline. Small print goes under it.
 */
export const EntryShell: React.FC<{
  backHref?: string;
  backLabel?: string;
  /** The place: its mark, name and a line about it (an EntryHeader). With one, the door is a card. */
  header?: React.ReactNode;
  /** Under the card: the terms, another way in. */
  below?: React.ReactNode;
  children?: React.ReactNode;
}> = ({ backHref, backLabel, header, below, children }) => {
  const t = useTranslations("common");
  const home = useSitePage();

  return (
    <div className="flex min-h-dvh w-full flex-col bg-background text-foreground">
      <header className="flex h-16 shrink-0 items-center justify-between px-5 sm:px-8">
        <Link href={home} className="inline-flex items-center gap-2 text-[15px] font-semibold tracking-tight text-foreground">
          <Logo size={26} />
          TinyFloor
        </Link>
        <Link
          href={backHref ?? home}
          className="-me-3 inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-foreground/[0.05] hover:text-foreground"
        >
          <ArrowLeft className="size-4 rtl:rotate-180" />
          {backLabel ?? t("back")}
        </Link>
      </header>
      <main className="flex flex-1 justify-center px-5 pb-12 pt-4 sm:items-center sm:px-6 sm:pb-20 sm:pt-0">
        <div className="entry-rise w-full max-w-[400px]">
          {header ? <EntryCard header={header}>{children}</EntryCard> : children}
          {below}
        </div>
      </main>
    </div>
  );
};

/** A door's card: one soft-cornered surface, everything in it on the same inset. */
export const entryCard =
  "squircle rounded-[36px] border border-border bg-card p-6 shadow-[0_1px_2px_rgb(0_0_0/0.04),0_24px_48px_-28px_rgb(0_0_0/0.22)] sm:p-7";

/** The card itself: the place on top, then, under a hairline edge to edge, what it asks. */
export function EntryCard({ header, children, className }: { header: React.ReactNode; children?: React.ReactNode; className?: string }) {
  return (
    <div className={cn(entryCard, className)}>
      {header}
      {children && (
        <>
          <div aria-hidden className="-mx-6 my-6 h-px bg-border sm:-mx-7" />
          {children}
        </>
      )}
    </div>
  );
}

/** A door's mark when it isn't a logo or an office: an icon on a soft tile. */
export function EntryIconMark({ children, tone = "quiet" }: { children: React.ReactNode; tone?: "quiet" | "warn" }) {
  return (
    <span
      className={cn(
        "squircle flex size-14 items-center justify-center rounded-[18px] [&_svg]:size-6",
        tone === "warn" ? "bg-warn/15 text-warn" : "bg-foreground/[0.06] text-muted-foreground",
      )}
    >
      {children}
    </span>
  );
}

/**
 * The top of a door: the place's mark, its name, a line about it, and
 * anything that says who is in there, centred at the top of its card.
 */
export function EntryHeader({
  mark,
  title,
  subtitle,
  detail,
  action,
  className,
}: {
  mark?: React.ReactNode;
  /** No longer shown: the title says where this is. */
  eyebrow?: React.ReactNode;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  detail?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center text-center", className)}>
      {action && <div className="mb-5">{action}</div>}
      {mark && <div className="mb-5">{mark}</div>}
      <h1 className="max-w-full break-words text-[24px] font-semibold leading-tight tracking-[-0.02em] text-foreground">{title}</h1>
      {subtitle && <p className="mt-1.5 text-[14px] leading-relaxed text-muted-foreground">{subtitle}</p>}
      {detail && <div className="mt-5">{detail}</div>}
    </div>
  );
}

/** A small rounded chip under the place: who is in, how many are on the team. */
export function EntryDetail({ lead, children }: { lead: React.ReactNode; children: React.ReactNode }) {
  return (
    <span className="inline-flex h-8 items-center gap-2 rounded-full border border-border bg-card pe-3 ps-1 [--face-ring:var(--ui-card)]">
      {lead}
      <span className="text-[12.5px] text-muted-foreground">{children}</span>
    </span>
  );
}

const labelClass = "flex items-baseline gap-2 text-[12.5px] font-medium text-muted-foreground mb-2";

export const Field: React.FC<{
  label: string;
  hint?: string;
  htmlFor?: string;
  children: React.ReactNode;
}> = ({ label, hint, htmlFor, children }) => {
  const content = (
    <>
      {label}
      {hint && <span className="font-normal normal-case tracking-normal text-[11px] opacity-80">{hint}</span>}
    </>
  );

  return (
    <div>
      {htmlFor ? (
        <label htmlFor={htmlFor} className={labelClass}>
          {content}
        </label>
      ) : (
        <p className={labelClass}>{content}</p>
      )}
      {children}
    </div>
  );
};

export const inputClass =
  "squircle w-full h-11 px-3.5 rounded-[14px] bg-background border border-border text-[16px] sm:text-[15px] text-foreground placeholder:text-faint outline-none transition-[border-color,box-shadow] duration-200 focus:border-foreground/35 focus:ring-4 focus:ring-foreground/[0.06]";
