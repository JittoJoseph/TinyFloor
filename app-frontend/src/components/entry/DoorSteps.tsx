"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { cn } from "web-shared/lib/utils";
import { ErrorNote } from "./ErrorNote";

/**
 * A door that asks a few things one after another (docs/product.md): what a
 * step asks, then the one big button, and one quiet way out under it when
 * the step has one. Going back a step is the door's own Back (EntryShell).
 */
export function DoorSteps({
  step,
  back = false,
  action,
  secondary,
  children,
  className,
}: {
  /** Which step this is: a new key slides the content in. */
  step: string;
  /** The last move was backwards, so the step slides in from the other side. */
  back?: boolean;
  /** The one big button. */
  action: ReactNode;
  /** A quieter choice under it, or nothing; its room is kept either way. */
  secondary?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col", className)}>
      <div key={step} className="entry-step" data-back={back}>
        {children}
      </div>
      <div className="pt-5">{action}</div>
      {secondary && <div className="mt-2 flex min-h-9 items-center justify-center text-center">{secondary}</div>}
    </div>
  );
}

/** A quiet choice under the big button: a text button, never a second big one. */
export function QuietChoice({ children, onClick, href }: { children: ReactNode; onClick?: () => void; href?: string }) {
  const className =
    "inline-flex min-h-9 cursor-pointer items-center rounded-full px-3 text-[13px] text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline";
  return href ? (
    <a href={href} className={className} onClick={onClick}>
      {children}
    </a>
  ) : (
    <button type="button" onClick={onClick} className={className}>
      {children}
    </button>
  );
}

/** Something went wrong on this step: said under what it asks, and scrolled into sight inside the door. */
export function StepError({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [children]);
  return (
    <div ref={box} className="mt-4">
      <ErrorNote>{children}</ErrorNote>
    </div>
  );
}
