"use client";

import type { ReactNode } from "react";
import { EntryShell } from "@/components/entry/EntryShell";

/**
 * Signing in and up: the same two halves as every door, TinyFloor's mark on
 * the blue one unless there's something better to show there (the office
 * being made, when signing up is on the way to it).
 */
export function CenteredAuthLayout({
  backHref,
  onBack,
  header,
  scene,
  below,
  footer,
  children,
}: {
  backHref?: string;
  onBack?: () => void;
  header: ReactNode;
  scene?: ReactNode;
  below?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <EntryShell backHref={backHref} onBack={onBack} header={header} scene={scene} below={below} footer={footer}>
      {children}
    </EntryShell>
  );
}
