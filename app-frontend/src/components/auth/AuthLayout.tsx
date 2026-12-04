"use client";

import type { ReactNode } from "react";
import { EntryShell } from "@/components/entry/EntryShell";

/** Signing in and up: the same card as every door, with nothing else on the page. */
export function CenteredAuthLayout({ backHref, header, below, children }: { backHref?: string; header: ReactNode; below?: ReactNode; children: ReactNode }) {
  return (
    <EntryShell backHref={backHref} header={header} below={below}>
      {children}
    </EntryShell>
  );
}
