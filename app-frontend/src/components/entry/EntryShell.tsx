"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { ArrowLeft } from "web-shared/components/ui/icons";
import { Link } from "@/lib/i18n/navigation";
import { Logo } from "web-shared/components/app/Logo";
import { cn } from "web-shared/lib/utils";
import { useSitePage } from "@/lib/links";
import { DoorWords } from "./DoorScene";

/**
 * Every door, and signing in: two halves. The place, as a bit of floor in
 * TinyFloor's blue (a DoorScene, or words: DoorWords), with the logo; and, on the plain half, what
 * the door asks: its header (an EntryHeader), the form, and small print under
 * it. On a phone the floor is a band across the top. `inset` fills the view
 * it's in instead of the page (the demo office's Your office), without the
 * logo, since the app's rail is beside it.
 */
export const EntryShell: React.FC<{
  backHref?: string;
  backLabel?: string;
  /** Back a step inside the door, in place of leaving it by backHref. */
  onBack?: () => void;
  /** The place: its mark, name and a line about it (an EntryHeader). */
  header?: React.ReactNode;
  /** The coloured half: a DoorScene or DoorWords. Without one, what TinyFloor is, in a line. */
  scene?: React.ReactNode;
  /** Under the form: the terms, another way in. */
  below?: React.ReactNode;
  /** At the foot of the plain half: small print. */
  footer?: React.ReactNode;
  inset?: boolean;
  children?: React.ReactNode;
}> = ({ backHref, backLabel, onBack, header, scene, below, footer, inset = false, children }) => {
  const t = useTranslations("common");
  const tEntry = useTranslations("entry");
  const home = useSitePage();
  // The way back sits over the step's title, with what it leaves: a step back inside the door (onBack), or out of it.
  const backClass =
    "-ms-2 mb-5 inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[10px] px-2 text-[13px] font-medium text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.05] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 squircle lg:mb-6";
  const backLabelNode = (
    <>
      <ArrowLeft className="size-4 rtl:rotate-180" />
      {backLabel ?? t("back")}
    </>
  );
  const back = inset ? null : onBack ? (
    <button type="button" onClick={onBack} className={backClass}>
      {backLabelNode}
    </button>
  ) : (
    // Out to the marketing site: in the desktop app (data-titlebar) that would open the browser mid-door, so there's none.
    <Link href={backHref ?? home} className={cn(backClass, /^https?:/.test(backHref ?? home) && "[:root[data-titlebar]_&]:hidden")}>
      {backLabelNode}
    </Link>
  );

  return (
    <div className={cn("flex w-full flex-col bg-card p-2.5 text-foreground sm:p-3 lg:flex-row lg:p-4 dark:bg-background", inset ? "absolute inset-0 z-[60] overflow-y-auto" : "min-h-(--app-height)")}>
      {/* The blue half: a squircle of its own, held off the page's edges. */}
      <aside className={cn("shrink-0 lg:sticky lg:w-[min(50%,760px)]", inset ? "lg:top-0 lg:h-full" : "lg:top-4 lg:h-[calc(var(--app-height)-2rem)]")}>
        <div className="door-scene squircle flex h-full flex-col overflow-hidden rounded-[30px] lg:rounded-[44px]">
          {!inset && (
            <header className="flex h-14 shrink-0 items-center px-5 text-white lg:h-16 lg:px-7">
              <Link href={home} className="inline-flex items-center gap-2 text-[15px] font-semibold tracking-tight [:root[data-titlebar]_&]:pointer-events-none">
                <Logo size={26} />
                TinyFloor
              </Link>
            </header>
          )}
          <div className={cn("flex flex-1 items-center justify-center px-5 pb-7 lg:px-10 lg:pb-16 lg:pt-0", inset ? "pt-5" : "pt-1")}>
            {scene ?? <DoorWords title={tEntry("sceneTitle")} line={tEntry("sceneLine")} />}
          </div>
        </div>
      </aside>
      {/* The plain half: one column, the way back over its title, and the small print at its foot. */}
      <main className="flex flex-1 flex-col px-3.5 sm:px-8 lg:px-16">
        <div className="flex flex-1 justify-center pb-10 pt-6 lg:items-center lg:py-16">
          <div className="entry-rise w-full max-w-[400px]">
            {back}
            {header}
            {children && <div className={header ? "mt-8" : undefined}>{children}</div>}
            {below}
          </div>
        </div>
        {footer && <div className="mx-auto w-full max-w-[400px] shrink-0 pb-4 lg:pb-6">{footer}</div>}
      </main>
    </div>
  );
};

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
  align = "start",
  className,
}: {
  mark?: React.ReactNode;
  /** No longer shown: the title says where this is. */
  eyebrow?: React.ReactNode;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  detail?: React.ReactNode;
  action?: React.ReactNode;
  /** Beside the floor it reads from the start; alone in a dialog, centred. */
  align?: "start" | "center";
  className?: string;
}) {
  const centred = align === "center";
  return (
    <div className={cn("flex flex-col", centred ? "items-center text-center" : "items-start text-start", className)}>
      {action && <div className="mb-5">{action}</div>}
      {mark && <div className="mb-5">{mark}</div>}
      <h1 className={cn("max-w-full text-balance break-words font-semibold text-foreground", centred ? "text-[24px]/[1.2] tracking-[-0.025em]" : "text-[30px]/[1.15] tracking-[-0.03em]")}>{title}</h1>
      {subtitle && <p className={cn("text-pretty leading-relaxed text-muted-foreground", centred ? "mt-1.5 text-[14px]" : "mt-2 text-[15px]")}>{subtitle}</p>}
      {detail && <div className="mt-5">{detail}</div>}
    </div>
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

/** A door's one big button: the same squircle as its fields. */
export const doorButtonClass = "squircle h-[52px] rounded-[17px] text-[15px]";

export const inputClass =
  "squircle w-full h-12 px-4 rounded-[17px] bg-card border border-border text-[16px] sm:text-[15px] text-foreground placeholder:text-faint outline-none shadow-[0_1px_2px_rgb(0_0_0/0.04)] transition-[border-color,box-shadow] duration-200 hover:border-border-strong focus:border-foreground/40 focus:ring-4 focus:ring-foreground/[0.06] dark:bg-foreground/[0.03]";
