"use client";

import { memo, useState } from "react";
import { initialsOf, readFace, toneOf } from "shared-protocol/profile";
import { API_URL } from "../lib/api";
import { cn } from "../lib/utils";

/** Where someone is, as a dot on their picture. Null is not here. */
export type PicturePresence = "available" | "busy" | "away" | "in_call" | "offline" | null;

const PRESENCE: Record<Exclude<PicturePresence, null>, string> = {
  available: "bg-ok",
  busy: "bg-destructive",
  away: "bg-warn",
  in_call: "bg-violet-500",
  offline: "bg-faint",
};

/**
 * Where photos come from: the API, where a new photo is a new address, so
 * each is cached for good (worker-api pictures.ts). A design page with no API
 * behind it points this at its own pictures.
 */
export const pictureSource = {
  url: (id: string, version: string) => `${API_URL}/pictures/${encodeURIComponent(id)}/${version}`,
};

/** Where someone's photo is. */
export const pictureUrl = (id: string, version: string) => pictureSource.url(id, version);

/** How round a squircle picture's corners are (round false), as a share of its size. */
export const PICTURE_ROUNDING = 0.3;

/**
 * Someone off the floor (chat, meetings, people lists): the photo they put up,
 * or their initials on their colour (shared-protocol profile.ts). The initials
 * are always underneath, so a photo still coming, or one that can't load,
 * never leaves a hole. A `ring` sets it apart from what's under it;
 * `speaking` rings it in ink, as a meeting's tiles do.
 */
export const ProfilePicture = memo(function ProfilePicture({
  id,
  name,
  face,
  size = 32,
  presence,
  ring,
  speaking = false,
  round = true,
  title,
  className,
}: {
  id: string;
  name: string;
  face?: string | null;
  size?: number;
  presence?: PicturePresence | string | null;
  /** The colour of a thin ring round it, to sit apart from its neighbours: usually the surface it's on. */
  ring?: string;
  speaking?: boolean;
  /** A circle, as people are everywhere; false for a squircle. */
  round?: boolean;
  title?: string;
  className?: string;
}) {
  const { picture } = readFace(face);
  const [failed, setFailed] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<string | null>(null);
  const showPhoto = !!picture && failed !== picture;
  // Once the photo is in, nothing of the colour or the initials is left behind it to show at its edges.
  const photoIn = showPhoto && loaded === picture;
  const radius = round ? "50%" : `${Math.round(size * PICTURE_ROUNDING)}px`;
  const edge = size >= 40 ? 2.5 : 2;
  const shadow = speaking
    ? ring
      ? `0 0 0 ${edge}px ${ring}, 0 0 0 ${edge + 2}px var(--ui-brand)`
      : `0 0 0 ${edge}px var(--ui-brand)`
    : ring
      ? `0 0 0 ${edge}px ${ring}`
      : undefined;
  const dot = Math.max(8, Math.round(size * 0.3));
  const letters = initialsOf(name);

  return (
    <span
      title={title}
      aria-hidden={title ? undefined : true}
      // One shape for all of it, the photo and the colour alike: a circle, or (round false) a squircle, ring and all.
      className={cn("relative inline-flex shrink-0 align-middle transition-shadow duration-200", !round && "squircle", className)}
      style={{ width: size, height: size, borderRadius: radius, boxShadow: shadow, ["--face-ring" as string]: ring }}
    >
      <span
        className={cn("relative flex size-full select-none items-center justify-center overflow-hidden font-medium leading-none text-white", !round && "squircle")}
        style={{
          borderRadius: radius,
          background: photoIn ? undefined : toneOf(id, face),
          fontSize: Math.max(8, Math.round(size * (letters.length > 1 ? 0.38 : 0.44))),
          letterSpacing: size >= 40 ? "0.01em" : undefined,
        }}
      >
        {!photoIn && letters}
        {showPhoto && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={pictureUrl(id, picture)}
            alt=""
            draggable={false}
            decoding="async"
            // A photo already in the cache can finish before the page's script is listening.
            ref={(element) => {
              if (element?.complete && element.naturalWidth > 0) setLoaded(picture);
            }}
            onLoad={() => setLoaded(picture)}
            onError={() => setFailed(picture)}
            className={cn("absolute inset-0 size-full object-cover", !round && "squircle")}
            style={{ borderRadius: radius }}
          />
        )}
        {/* A hairline inside the edge, so a pale photo doesn't melt into a pale page. */}
        {showPhoto && (
          <span className={cn("pointer-events-none absolute inset-0 shadow-[inset_0_0_0_1px_rgb(0_0_0/0.08)]", !round && "squircle")} style={{ borderRadius: radius }} />
        )}
      </span>
      {presence && PRESENCE[presence as Exclude<PicturePresence, null>] && (
        <span
          className={cn("absolute rounded-full ring-2 ring-[var(--face-ring,var(--ui-card))]", PRESENCE[presence as Exclude<PicturePresence, null>])}
          style={{ width: dot, height: dot, right: -Math.round(dot * 0.25), bottom: -Math.round(dot * 0.25) }}
        />
      )}
    </span>
  );
});
