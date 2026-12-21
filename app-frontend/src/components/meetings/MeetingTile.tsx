"use client";

import { memo, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { MicOff, MonitorUp } from "web-shared/components/ui/icons";
import { cn } from "web-shared/lib/utils";
import { Avatar } from "@/components/character/Avatar";
import { lookStyle, useVideoLook } from "@/lib/videoLook";

/** A card's surface while there's no picture: the page's own ink, faintly, in either theme. */
export const TILE_SURFACE = "color-mix(in oklab, var(--ui-foreground) 5.5%, var(--ui-background))";

/**
 * One person in a meeting: their camera when it's on; otherwise a calm
 * surface with their profile picture in the middle. The picture is always
 * underneath, and the camera fades in over it on its first frame, so a camera
 * still coming is never an empty box. Nothing glows: a hairline turns into an
 * ink ring while they talk, and the corner says whether their mic is off or,
 * while they talk, shows it moving. A picture stretched while a sharper one is
 * on its way is softened a touch; one that stops moving goes blurred and dim
 * under their profile picture until it moves again. Sound never comes from a tile: every voice plays once, from
 * MeetingAudio, whether its tile is on screen or not.
 */
export const MeetingTile = memo(function MeetingTile({
  id,
  name,
  label,
  face,
  video,
  speaking,
  micOff,
  connecting,
  mirror,
  screen,
  compact,
  contain,
  caption,
  quiet,
  onVideoSize,
  className,
  style,
}: {
  id: string;
  name: string;
  /** What the corner says, when it isn't their name ("You"). */
  label?: string;
  /** Their photo or colour; looked up by id when it isn't given. */
  face?: string | null;
  video: MediaStream | null;
  speaking: boolean;
  micOff: boolean;
  /**
   * Their voice is on its way but hasn't reached you yet: their picture faded,
   * and this under it, so you don't start talking before you can hear each other.
   */
  connecting?: string;
  mirror?: boolean;
  /** A shared screen: letterboxed, never cropped. */
  screen?: boolean;
  /** A small tile: the column beside the big one, the floor's card. */
  compact?: boolean;
  /** The whole picture, never cropped: the big card, where a face cut off would be odd. */
  contain?: boolean;
  /** A line under the picture while there's no video ("Waiting for others to join"). */
  caption?: string;
  /** Talking shown by a lighter ring: the small dark window, where a full one framed the whole card. */
  quiet?: boolean;
  /** The video's own size, once a frame is in and whenever it changes (a shared window resized). */
  onVideoSize?: (width: number, height: number) => void;
  className?: string;
  style?: CSSProperties;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const sized = useRef(onVideoSize);
  useEffect(() => {
    sized.current = onVideoSize;
  });
  const box = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  const has = !!video?.getVideoTracks().length;
  // Shown once its first frame is in: until then their picture stays, and the camera fades in over it.
  const [ready, setReady] = useState(false);
  const showing = has && ready;
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setHeight(Math.round(entry.contentRect.height / 6) * 6));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const size = compact ? Math.max(28, Math.min(64, Math.round(height * 0.34))) : Math.max(44, Math.min(112, Math.round(height * 0.26)));
  const talking = speaking && !micOff && !screen && !connecting;
  const look = useVideoLook(ref, { active: showing, fit: screen || contain ? "contain" : "cover", freeze: !screen && !mirror });

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (element.srcObject !== video) {
      element.srcObject = video;
      setReady(false);
    }
    if (!video) return;
    const shown = () => {
      if (!element.videoWidth) return;
      setReady(true);
      sized.current?.(element.videoWidth, element.videoHeight);
    };
    shown();
    element.addEventListener("loadeddata", shown);
    element.addEventListener("resize", shown);
    return () => {
      element.removeEventListener("loadeddata", shown);
      element.removeEventListener("resize", shown);
    };
  }, [video]);

  return (
    <div
      ref={box}
      style={{ ...style, background: screen ? undefined : TILE_SURFACE }}
      className={cn(
        "squircle group/tile relative isolate overflow-hidden [container-type:size]",
        compact ? "rounded-[16px]" : "rounded-[22px]",
        screen && "bg-[#141416]",
        className,
      )}
    >
      {!screen && (
        <div className={cn("absolute inset-0 flex flex-col items-center justify-center", compact ? "gap-1.5" : "gap-3.5")}>
          {height > 0 && (
            <span aria-hidden className={cn("flex transition-opacity duration-300", !!connecting && "opacity-45")}>
              <Avatar id={id} name={name} face={face} size={size} />
            </span>
          )}
          {(compact ? caption : connecting || caption) && <p className={cn("text-muted-foreground", compact ? "text-[11.5px]" : "text-[13px]")}>{compact ? caption : (connecting ?? caption)}</p>}
        </div>
      )}
      <video
        ref={ref}
        autoPlay
        playsInline
        muted
        style={lookStyle(look)}
        className={cn(
          "absolute inset-0 size-full transition-[opacity,filter,transform] duration-[400ms] ease-out",
          screen || contain ? "object-contain" : "object-cover",
          mirror && "-scale-x-100",
          showing ? "opacity-100" : "opacity-0",
        )}
      />

      {/* A picture that stopped moving: their profile picture over it until it moves again. */}
      {!screen && height > 0 && (
        <span
          aria-hidden
          className={cn(
            "pointer-events-none absolute inset-0 flex items-center justify-center transition-opacity duration-[400ms]",
            showing && look.frozen ? "opacity-100" : "opacity-0",
          )}
        >
          <Avatar id={id} name={name} face={face} size={size} />
        </span>
      )}

      {/* A screen on its way: said, rather than a black box. */}
      {screen && !showing && caption && (
        <p className="absolute inset-0 flex items-center justify-center text-[13px] text-white/60">{caption}</p>
      )}

      {/* A shade under the name, only over a picture, so white words stay readable. */}
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/45 to-transparent transition-opacity duration-300",
          showing || screen ? "opacity-100" : "opacity-0",
        )}
      />

      <span
        className={cn(
          "absolute max-w-[calc(100%-2rem)] truncate font-medium transition-colors duration-300",
          showing || screen ? "text-white [text-shadow:0_1px_2px_rgb(0_0_0/0.35)]" : "text-foreground/80",
          compact ? "bottom-2 start-2.5 text-[11.5px]" : "bottom-3.5 start-4 text-[13px]",
        )}
      >
        {screen && <MonitorUp className="me-1.5 inline size-3.5 align-[-2px]" aria-hidden />}
        {label ?? name}
      </span>

      {/* The corner: the mic's state. Off, a quiet badge; talking, three bars moving. */}
      {!screen && (micOff || talking) && (
        <span
          aria-hidden
          className={cn(
            "squircle absolute flex items-center justify-center [&_svg]:size-3.5",
            compact ? "end-2 top-2 size-6 rounded-[8px]" : "end-3 top-3 size-7 rounded-[10px]",
            talking ? "bg-foreground text-background" : showing ? "bg-black/40 text-white backdrop-blur-md" : "bg-foreground/[0.07] text-foreground/70",
          )}
        >
          {talking ? <Bars /> : <MicOff />}
        </span>
      )}

      <span
        aria-hidden
        className={cn(
          "squircle pointer-events-none absolute inset-0 rounded-[inherit] ring-inset transition-shadow duration-150",
          talking ? (quiet ? "ring-[1.5px] ring-foreground/55" : "ring-2 ring-foreground") : "ring-1 ring-foreground/[0.05]",
        )}
      />
    </div>
  );
});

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
