"use client";

import type { ReactNode } from "react";
import { faceTint } from "web-shared/components/ui/Face";
import { Maximize2, MicOff } from "web-shared/components/ui/icons";
import { cn } from "web-shared/lib/utils";
import { AvatarOf } from "@/components/character/Avatar";
import { surface } from "@/components/room/ui";

/** One end of a call, as the card shows them. */
export interface DuoPerson {
  id: string;
  name: string;
  /** Their camera, when it's on (a MediaStream in the app; a stand-in in the preview). */
  video: ReactNode | null;
  mic: boolean;
  speaking: boolean;
}

/*
 * One measure throughout, so the corners run parallel: the card is padded by
 * GAP all round and its halves are GAP apart, and a half's corner is the
 * card's less GAP. Squircles, where the browser draws them.
 */
export const DUO_GAP = 6;
export const DUO_OUTER = 26;
const INNER = DUO_OUTER - DUO_GAP;
const squircle = "[corner-shape:squircle]";

/**
 * A call between two people on the floor, as one card in place of a pill
 * for each: two halves side by side, them and you, each their camera or,
 * with it off, their colour and their face; who's talking ringed in ink, as
 * in a meeting; how long it's been on theirs. The floor's own surface, in
 * the theme's light or dark; the call's keys are in the dock below.
 */
export function DuoCard({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(surface, squircle, "on-floor pointer-events-auto grid w-full max-w-[21rem] grid-cols-2 text-foreground", className)}
      style={{ borderRadius: DUO_OUTER, padding: DUO_GAP, gap: DUO_GAP }}
    >
      {children}
    </div>
  );
}

/** One half: their camera, or their colour with their face; their name, and on theirs, the time (or that it's still connecting). */
export function DuoHalf({
  person,
  label,
  note,
  dim = false,
  open,
}: {
  person: DuoPerson;
  label: string;
  note?: string;
  dim?: boolean;
  /** A camera can be seen large: pressed, it is, and its label says so. */
  open?: { label: string; onOpen: () => void };
}) {
  const video = !!person.video;
  // On a camera, the meeting tiles' own badge; on their colour, the card's.
  const chip = video ? "bg-black/45 text-white backdrop-blur-sm" : "bg-card text-foreground shadow-sm";
  const Shell = video && open ? "button" : "div";
  return (
    <Shell
      {...(Shell === "button" ? { type: "button" as const, onClick: open!.onOpen, title: open!.label, "aria-label": `${label}. ${open!.label}` } : {})}
      className={cn("group relative block aspect-[5/4] overflow-hidden bg-muted text-start", Shell === "button" && "cursor-pointer", squircle)}
      style={{ borderRadius: INNER, background: video ? undefined : faceTint(person.id) }}
    >
      {person.video ?? (
        <span className={cn("absolute inset-0 flex items-center justify-center pb-2 transition-opacity", dim && "opacity-50")}>
          <AvatarOf id={person.id} size={48} ring="var(--ui-card)" speaking={person.speaking} />
        </span>
      )}
      {/* Talking with a camera on: the half itself is ringed, as a meeting's tile is. */}
      {video && person.speaking && (
        <span aria-hidden className={cn("pointer-events-none absolute inset-0 shadow-[inset_0_0_0_2px_var(--ui-brand)]", squircle)} style={{ borderRadius: INNER }} />
      )}
      {note && <span className={cn("absolute end-2 top-2 flex h-5 items-center rounded-full px-1.5 text-[11px] font-semibold tabular-nums", chip)}>{note}</span>}
      <span className={cn("absolute bottom-2 start-2 flex h-6 max-w-[calc(100%-1rem)] items-center gap-1 rounded-full px-2 text-[12px] font-medium", chip)}>
        {!person.mic && <MicOff className={cn("size-3.5 shrink-0", !video && "text-brand")} />}
        <span className="truncate">{label}</span>
      </span>
      {Shell === "button" && (
        <span aria-hidden className="absolute end-2 bottom-2 flex size-6 items-center justify-center rounded-full bg-black/45 text-white opacity-0 backdrop-blur-sm transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
          <Maximize2 className="size-3" />
        </span>
      )}
    </Shell>
  );
}
