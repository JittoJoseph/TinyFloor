"use client";

import { memo, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { MicOff, MonitorUp, Pin, PinOff } from "web-shared/components/ui/icons";
import { faceTint } from "web-shared/components/ui/Face";
import { cn } from "web-shared/lib/utils";
import { Avatar, AvatarOf } from "@/components/character/Avatar";

/**
 * One person in a meeting, the way Meet draws them: their camera when it's
 * on; otherwise their own colour, faintly, with their character in the middle
 * (as a call's card and a board's column draw them). Nothing glows. A
 * hairline turns into a ring while they talk, and the corner says whether
 * their mic is off or, while they talk, shows it moving. A tile can be pinned,
 * to keep it big on your stage. Sound never comes from a tile: every voice
 * plays once, from MeetingAudio, whether its tile is on screen or not.
 */
export const MeetingTile = memo(function MeetingTile({
  id,
  name,
  character,
  video,
  speaking,
  micOff,
  connecting,
  mirror,
  screen,
  compact,
  contain,
  caption,
  pin,
  quiet,
  className,
  style,
}: {
  id: string;
  name: string;
  /** Their character, drawn while there's no video; not given, it's looked up by their id (useCharacter). */
  character?: string | null;
  /** A stream with the video to show, when there is one. */
  video: MediaStream | null;
  speaking: boolean;
  micOff: boolean;
  /**
   * Their voice is on its way but hasn't reached you yet: this, said under a
   * faded circle, so you don't start talking before you can hear each other.
   */
  connecting?: string;
  /** Your own camera, the way a mirror shows it. */
  mirror?: boolean;
  /** A shared screen: letterboxed, never cropped. */
  screen?: boolean;
  /** A small tile: the column beside the big one, the floor's card. */
  compact?: boolean;
  /** The whole picture, never cropped: the big card, where a face cut off would be odd. */
  contain?: boolean;
  /** A line under the circle while there's no video ("Waiting for others to join"). */
  caption?: string;
  /** Talking shown by a lighter ring: the small dark window, where a full one framed the whole card. */
  quiet?: boolean;
  /** Pinning it big, or letting it go: shown on hover, and always while pinned. */
  pin?: { pinned: boolean; label: string; onToggle: () => void };
  className?: string;
  style?: CSSProperties;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  const showing = !!video?.getVideoTracks().length;
  // The character drawn to the card's size: about a third of its height, within reason.
  useLayoutEffect(() => {
    const element = box.current;
    if (!element || showing) return;
    const observer = new ResizeObserver(([entry]) => setHeight(Math.round(entry.contentRect.height)));
    observer.observe(element);
    return () => observer.disconnect();
  }, [showing]);
  const face = compact ? Math.max(28, Math.min(72, Math.round(height * 0.42))) : Math.max(48, Math.min(152, Math.round(height * 0.34)));
  const talking = speaking && !micOff && !screen && !connecting;

  useEffect(() => {
    const element = ref.current;
    if (element && element.srcObject !== video) element.srcObject = video;
  }, [video]);

  return (
    <div
      ref={box}
      style={{ ...style, ...(screen ? {} : { background: faceTint(id) }) }}
      className={cn(
        "squircle group/tile relative isolate overflow-hidden [container-type:size]",
        compact ? "rounded-[18px]" : "rounded-[28px]",
        screen && "bg-[#161618]",
        className,
      )}
    >
      <video
        ref={ref}
        autoPlay
        playsInline
        muted
        className={cn(
          "absolute inset-0 size-full",
          screen || contain ? "object-contain" : "object-cover",
          mirror && "-scale-x-100",
          !showing && "invisible",
        )}
      />
      {!showing && (
        <div className={cn("absolute inset-0 flex flex-col items-center justify-center", compact ? "gap-2" : "gap-4")}>
          <span aria-hidden className={cn("transition-opacity duration-300", !!connecting && "opacity-40")}>
            {height > 0 && (character === undefined ? <AvatarOf id={id} size={face} /> : <Avatar id={id} character={character} size={face} />)}
          </span>
          {(connecting || caption) && (
            <p className={cn("text-muted-foreground", compact ? "-mt-2 text-[11.5px]" : "text-[13px]")}>{connecting ?? caption}</p>
          )}
        </div>
      )}

      {/* A shade under the name, only over a picture, so white words stay readable. */}
      {(showing || screen) && (
        <span aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/50 to-transparent" />
      )}

      <span
        className={cn(
          "absolute bottom-3 start-4 max-w-[calc(100%-2rem)] truncate font-medium",
          showing || screen ? "text-white [text-shadow:0_1px_2px_rgb(0_0_0/0.4)]" : "text-foreground/90",
          compact ? "bottom-2 start-2.5 text-[11.5px]" : "text-[13px]",
        )}
      >
        {screen && <MonitorUp className="me-1.5 inline size-3.5 align-[-2px]" aria-hidden />}
        {name}
      </span>

      {/* The corner: the mic's state. Off, a quiet badge; talking, three bars moving. */}
      {!screen && (micOff || talking) && (
        <span
          aria-hidden
          className={cn(
            "squircle absolute flex items-center justify-center",
            compact ? "end-2 top-2 size-6 rounded-[9px]" : "end-3 top-3 size-8 rounded-[12px]",
            talking ? "bg-brand text-brand-foreground" : "bg-black/45 text-white backdrop-blur-sm",
          )}
        >
          {talking ? <Bars /> : <MicOff className="size-3.5" />}
        </span>
      )}

      <span
        aria-hidden
        className={cn(
          "squircle pointer-events-none absolute inset-0 rounded-[inherit] ring-inset transition-shadow duration-150",
          talking ? (quiet ? "ring-[1.5px] ring-brand/55" : "ring-2 ring-brand") : "ring-1 ring-foreground/[0.06]",
        )}
      />

      {pin && (
        <button
          type="button"
          onClick={pin.onToggle}
          aria-label={pin.label}
          title={pin.label}
          aria-pressed={pin.pinned}
          className={cn(
            "squircle absolute start-3 top-3 flex size-8 cursor-pointer items-center justify-center rounded-[12px] bg-black/45 text-white outline-none backdrop-blur-sm transition-opacity hover:bg-black/65 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-white/70 [&_svg]:size-3.5",
            pin.pinned ? "opacity-100" : "opacity-0 group-hover/tile:opacity-100 [@media(hover:none)]:opacity-100",
          )}
        >
          {pin.pinned ? <PinOff /> : <Pin />}
        </button>
      )}
    </div>
  );
});

/** Someone's voice, as three small bars that rise and fall. */
function Bars() {
  return (
    <span className="flex h-3 items-center gap-[2px]">
      {[0, 160, 80].map((delay) => (
        <span
          key={delay}
          className="w-[3px] rounded-full bg-current motion-safe:animate-[voice_0.8s_ease-in-out_infinite]"
          style={{ height: "100%", animationDelay: `${delay}ms` }}
        />
      ))}
    </span>
  );
}
