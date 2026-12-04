import type { ReactNode } from "react";
import { Unlink } from "web-shared/components/ui/icons";
import { EntryHeader, EntryIconMark, EntryShell } from "./EntryShell";

/** A door that does not open: what happened, and the one place to go instead. */
export function EntryProblem({ backHref, title, body, children }: { backHref?: string; title: string; body: string; children: ReactNode }) {
  return (
    <EntryShell
      backHref={backHref}
      header={
        <EntryHeader
          mark={
            <EntryIconMark><Unlink /></EntryIconMark>
          }
          title={title}
          subtitle={body}
        />
      }
    >
      <div className="flex flex-col gap-2.5">{children}</div>
    </EntryShell>
  );
}
