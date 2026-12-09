"use client";

import type { ReactNode } from "react";
import { faceTint } from "web-shared/components/ui/Face";
import { ExpandDiagonal, MicOff, ShrinkDiagonal } from "web-shared/components/ui/icons";
import { cn } from "web-shared/lib/utils";
import { AvatarOf } from "@/components/character/Avatar";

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
export const DUO_INNER = DUO_OUTER - DUO_GAP;
const squircle = "[corner-shape:squircle]";
/** The dock's material, solid: nothing of the floor shows through a call, round its pictures or under its rows. */
const MATERIAL = "border border-border bg-card shadow-float [--face-ring:var(--ui-card)]";

/** The little labels on a half: its name, how long the call has gone on. Over a camera they're glass; over a colour, the card. */
const chipOn = (video: boolean) => (video ? "bg-black/45 text-white backdrop-blur-md" : "bg-card text-foreground shadow-[0_1px_2px_rgb(0_0_0/0.08)]");
const CHIP = "squircle flex h-6 items-center gap-1 rounded-[9px] px-2 text-[12px] font-medium";

/**
 * A call between two people on the floor, as one card in place of a pill
 * for each: two halves side by side, them and you, each their camera or,
 * with it off, their colour and their face; who's talking ringed in ink, as
 * in a meeting. Below them, rows grow out of the card for what's going on
 * that you can join (the board, a shared screen: `rows`). The floor's own
 * surface, in the theme's light or dark; the call's keys are in the dock.
 */
export function DuoCard({ children, rows, className }: { children: ReactNode; rows?: ReactNode; className?: string }) {
  return (
    <div
      className={cn(MATERIAL, squircle, "on-floor pointer-events-auto w-full max-w-[21rem] text-foreground [--row-bg:var(--ui-card)]", className)}
      style={{ borderRadius: DUO_OUTER, padding: DUO_GAP }}
    >
      <div className="grid grid-cols-2" style={{ gap: DUO_GAP }}>
        {children}
      </div>
      {rows}
    </div>
  );
}

/** One half: their camera, or their colour with their face; their name, and on yours, how long it's been on (or on theirs, that it's still connecting). */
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
  /** A camera can be seen large: pressed, it is. */
  open?: { label: string; onOpen: () => void; tile?: string };
}) {
  const video = !!person.video;
  const chip = chipOn(video);
  const Shell = video && open ? "button" : "div";
  return (
    <Shell
      {...(Shell === "button" ? { type: "button" as const, onClick: open!.onOpen, title: open!.label, "aria-label": `${label}. ${open!.label}`, "data-tile": open!.tile } : {})}
      className={cn("group relative block aspect-[5/4] overflow-hidden bg-muted text-start outline-none", Shell === "button" && "cursor-pointer focus-visible:ring-2 focus-visible:ring-ring/60", squircle)}
      style={{ borderRadius: DUO_INNER, background: video ? undefined : faceTint(person.id) }}
    >
      {person.video ?? (
        <span className={cn("absolute inset-0 flex items-center justify-center pb-2 transition-opacity", dim && "opacity-50")}>
          <AvatarOf id={person.id} size={52} speaking={person.speaking} />
        </span>
      )}
      {/* Talking with a camera on: the half itself is ringed, as a meeting's tile is. */}
      {video && person.speaking && (
        <span aria-hidden className={cn("pointer-events-none absolute inset-0 shadow-[inset_0_0_0_2px_var(--ui-brand)]", squircle)} style={{ borderRadius: DUO_INNER }} />
      )}
      {note && <span className={cn(CHIP, "absolute end-2 top-2 px-1.5 text-[11.5px] font-semibold tabular-nums", chip)}>{note}</span>}
      <span className={cn(CHIP, "absolute bottom-2 start-2 max-w-[calc(100%-1rem)]", Shell === "button" && "group-hover:max-w-[calc(100%-2.75rem)]", chip)}>
        {!person.mic && <MicOff className={cn("size-3.5 shrink-0", !video && "text-brand")} />}
        <span className="truncate">{label}</span>
      </span>
      {/* Pointed at, a camera says it opens large: a key of the same glass as its name, on the same line. */}
      {Shell === "button" && (
        <span
          aria-hidden
          className={cn(
            CHIP,
            "absolute bottom-2 end-2 w-6 justify-center px-0 opacity-0 transition-[opacity,transform] duration-150 [transform:scale(0.85)] group-hover:opacity-100 group-hover:[transform:none] group-focus-visible:opacity-100 group-focus-visible:[transform:none]",
            chip,
          )}
        >
          <ExpandDiagonal className="size-3.5" strokeWidth={1.9} />
        </span>
      )}
    </Shell>
  );
}

/** The large view's corners: the card's, a few px rounder at this size, and the picture's inside it less GAP. */
const LARGE_OUTER = 30;
export const LARGE_INNER = LARGE_OUTER - DUO_GAP;

/**
 * One camera or screen of a call between two, opened large over the floor:
 * the same card grown, the picture filling it, and the rest of the call
 * small in its corner (`insets`), pressed to swap. Its name at the foot, how
 * long it's been on and the way back at the top; Escape puts it back too.
 */
export function DuoLarge({
  children,
  label,
  micOff,
  note,
  shrink,
  insets,
  rows,
}: {
  /** The picture, filling it. */
  children: ReactNode;
  label: ReactNode;
  micOff?: boolean;
  note?: string;
  shrink: { label: string; onShrink: () => void };
  insets?: ReactNode;
  rows?: ReactNode;
}) {
  const glass = chipOn(true);
  return (
    <div
      className={cn(MATERIAL, squircle, "on-floor pointer-events-auto w-[min(100%,calc((var(--app-height)-14rem)*16/9))] text-foreground [--row-bg:var(--ui-card)] sm:w-[min(100%,calc((var(--app-height)-12.5rem)*16/9))]")}
      style={{ borderRadius: LARGE_OUTER, padding: DUO_GAP }}
    >
      <div className={cn("relative aspect-video overflow-hidden bg-[#111113]", squircle)} style={{ borderRadius: LARGE_INNER }}>
        {children}
        {note && <span className={cn(CHIP, "absolute start-3 top-3 h-7 rounded-[10px] px-2 text-[12px] font-semibold tabular-nums", glass)}>{note}</span>}
        <button
          type="button"
          onClick={shrink.onShrink}
          data-shrink
          title={shrink.label}
          aria-label={shrink.label}
          className={cn(
            CHIP,
            "absolute end-3 top-3 size-8 cursor-pointer justify-center rounded-[11px] px-0 outline-none transition-colors hover:bg-black/60 focus-visible:ring-2 focus-visible:ring-white/60",
            glass,
          )}
        >
          <ShrinkDiagonal className="size-4" strokeWidth={1.9} />
        </button>
        <span className={cn(CHIP, "absolute bottom-3 start-3 h-7 max-w-[calc(100%-1.5rem)] rounded-[10px] px-2.5 text-[12.5px]", glass)}>
          {micOff && <MicOff className="size-3.5 shrink-0" />}
          {label}
        </span>
        {insets && <div className="absolute bottom-3 end-3 flex w-[clamp(5.5rem,18%,10rem)] flex-col gap-2">{insets}</div>}
      </div>
      {rows}
    </div>
  );
}

/** The rest of a call, small in the corner of the large view: their camera, or their colour and face; pressed, it's the large one. */
export function DuoInset({ person, label, onOpen }: { person: DuoPerson; label: string; onOpen: () => void }) {
  const video = !!person.video;
  return (
    <button
      type="button"
      onClick={onOpen}
      title={label}
      aria-label={label}
      className={cn(
        "relative block aspect-[4/3] w-full cursor-pointer overflow-hidden shadow-[0_10px_28px_-10px_rgb(0_0_0/0.7)] outline-none ring-1 ring-white/15 transition-transform hover:scale-[1.03] focus-visible:ring-2 focus-visible:ring-white/70",
        squircle,
      )}
      style={{ borderRadius: 14, background: video ? "#111113" : faceTint(person.id) }}
    >
      {person.video ?? (
        <span className="absolute inset-0 flex items-center justify-center">
          <AvatarOf id={person.id} size={36} speaking={person.speaking} />
        </span>
      )}
      {video && person.speaking && <span aria-hidden className={cn("pointer-events-none absolute inset-0 shadow-[inset_0_0_0_2px_var(--ui-brand)]", squircle)} style={{ borderRadius: 14 }} />}
      {!person.mic && (
        <span className="squircle absolute bottom-1.5 start-1.5 flex size-5 items-center justify-center rounded-[7px] bg-black/50 text-white backdrop-blur-md">
          <MicOff className="size-3" />
        </span>
      )}
    </button>
  );
}
