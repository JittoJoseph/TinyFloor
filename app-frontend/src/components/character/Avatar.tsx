"use client";

import { Face, faceTone, type Presence } from "web-shared/components/ui/Face";
import { cn } from "web-shared/lib/utils";
import { useFloor } from "@/lib/floor";
import { CharacterBust } from "./CharacterBust";

/**
 * How the head sits in the circle, the same at every size: drawn at this much
 * of the circle (of the art's 40 px head-and-shoulders), centred on this row
 * of the frame's 64, so the hair clears the top and the shoulders meet the
 * bottom edge.
 */
const SCALE = 0.8;
const CENTER = 33;

/**
 * Someone as a picture, everywhere: a circle in their own colour (the one
 * their name tag and pointer wear) with their character's head in it. A
 * `ring` sets it apart from what's under it (faces in a row, a photo);
 * `speaking` rings it in ink, as a meeting's tiles do. Someone without a character (not on a floor
 * yet) is their colour's face.
 */
export function Avatar({
  id,
  character,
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
      {character ? (
        <CharacterBust
          character={character}
          size={size}
          corner={0.5}
          background={faceTone(id)}
          zoom={(SCALE * size) / 40}
          center={CENTER}
          presence={presence}
          alive={alive}
        />
      ) : (
        <Face seed={id} size={size} presence={(presence ?? null) as Presence} />
      )}
    </span>
  );
}

/** The same, for someone known only by id: their character is looked up on the floor. */
export function AvatarOf({ id, ...rest }: Omit<Parameters<typeof Avatar>[0], "character">) {
  const character = useFloor().find((one) => one.id === id)?.character;
  return <Avatar id={id} character={character} {...rest} />;
}

/**
 * A few people, overlapping, each set apart by a ring of what's under them
 * (`ring`): who is in a meeting, who is beside you. Someone known only by id
 * has their character looked up on the floor.
 */
export function AvatarStack({
  people,
  size = 24,
  max = 3,
  ring = "var(--ui-card)",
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
    <span className={cn("flex shrink-0 items-center", className)}>
      {people.slice(0, max).map((person, index) => {
        const style = index ? "relative" : undefined;
        return (
          <span key={person.id} className={style} style={index ? { marginInlineStart: overlap } : undefined}>
            {person.character === undefined ? (
              <AvatarOf id={person.id} size={size} ring={ring} />
            ) : (
              <Avatar id={person.id} character={person.character} size={size} ring={ring} />
            )}
          </span>
        );
      })}
    </span>
  );
}
