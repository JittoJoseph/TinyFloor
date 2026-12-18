"use client";

import { DOOR_PRESETS } from "shared-protocol/character";
import { toneOf } from "shared-protocol/profile";
import { cn } from "../lib/utils";
import { CharacterBust } from "./CharacterBust";
import { faceTone, type Presence } from "./ui/Face";

/**
 * How the head sits in the circle, the same at every size: drawn at this much
 * of the circle (of the art's 40 px head-and-shoulders), centred on this row
 * of the frame's 64, so the hair clears the top and the shoulders meet the
 * bottom edge.
 */
const SCALE = 0.94;
const CENTER = 34;

/**
 * Someone as a picture, everywhere: a circle in their own colour with their
 * character's head in it: the one they picked for their profile picture when
 * their `face` is given, else the one their name tag and pointer wear. A
 * `ring` sets it apart from what's under it (faces in a row, a photo);
 * `speaking` rings it in ink, as a meeting's tiles do. Someone whose character isn't known is
 * shown as a stand-in one (standIn).
 */
export function Avatar({
  id,
  character,
  face,
  size = 32,
  presence,
  ring,
  speaking = false,
  alive = false,
  title,
  className,
}: {
  id: string;
  character?: string | null;
  /** Their profile picture's (users.face): the circle wears the colour picked there. */
  face?: string | null;
  size?: number;
  presence?: Presence | string | null;
  /** The colour of a thin ring round it, to sit apart from its neighbours: usually the surface it's on. */
  ring?: string;
  speaking?: boolean;
  /** Breathing, as on the floor, rather than a still picture. */
  alive?: boolean;
  title?: string;
  className?: string;
}) {
  const edge = size >= 40 ? 2.5 : 2;
  const shadow = speaking
    ? // Ink, as a meeting's tiles ring whoever's talking; outside the separating ring, if there is one.
      ring
      ? `0 0 0 ${edge}px ${ring}, 0 0 0 ${edge + 2}px var(--ui-brand)`
      : `0 0 0 ${edge}px var(--ui-brand)`
    : ring
      ? `0 0 0 ${edge}px ${ring}`
      : undefined;
  return (
    <span
      title={title}
      className={cn("relative inline-flex shrink-0 rounded-full transition-shadow duration-200", className)}
      style={{ width: size, height: size, boxShadow: shadow, ["--face-ring" as string]: ring }}
    >
      <CharacterBust
        character={character || standIn(id)}
        size={size}
        corner={0.5}
        background={face === undefined ? faceTone(id) : toneOf(id, face)}
        zoom={(SCALE * size) / 40}
        center={CENTER}
        presence={presence}
        alive={alive}
      />
    </span>
  );
}

/**
 * Someone whose character isn't known here (they left the lobby, or were
 * taken out of the office): one of the floor's first eight, the same one for
 * them every time, in their own colour, rather than a face that isn't theirs
 * to change.
 */
function standIn(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0;
  return DOOR_PRESETS[Math.abs(hash) % DOOR_PRESETS.length];
}

/**
 * A few people, overlapping, each set apart by a ring of what's under them
 * (`ring`), drawn as they're given: their characters known. (The app's own
 * looks up anyone given by id alone.)
 */
export function AvatarRow({
  people,
  size = 24,
  max = 3,
  ring = "var(--face-ring, var(--ui-card))",
  className,
}: {
  people: readonly { id: string; character?: string | null }[];
  size?: number;
  max?: number;
  ring?: string;
  className?: string;
}) {
  const overlap = -Math.round(size * 0.28);
  return (
    <span className={cn("isolate flex shrink-0 items-center", className)}>
      {people.slice(0, max).map((person, index) => (
        <span key={person.id} className="relative" style={{ zIndex: max - index, marginInlineStart: index ? overlap : undefined }}>
          <Avatar id={person.id} character={person.character} size={size} ring={ring} />
        </span>
      ))}
    </span>
  );
}
