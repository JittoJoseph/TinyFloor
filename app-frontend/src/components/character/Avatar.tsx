"use client";

import { Avatar as CharacterAvatar } from "web-shared/components/Avatar";
import { ProfilePicture, type PicturePresence } from "web-shared/components/ProfilePicture";
import { cn } from "web-shared/lib/utils";
import { usePlaceIfAny } from "@/components/app/place";
import { useAuthIfAny } from "@/contexts/AuthContext";
import { useFloor } from "@/lib/floor";

/**
 * Someone's character, as a head in a circle: for what is about the floor
 * itself (the character you walk as, and editing it). Everywhere else people
 * show as their profile picture (Avatar).
 */
export { CharacterAvatar };

interface Known {
  name?: string;
  /** An AI agent: always at its desk, so no presence dot; what it's up to is said in words. */
  agent?: boolean;
  face?: string | null;
  character?: string | null;
}

/** People by id, made once for each list of them (a new list is a new array): a lookup, not a search, per picture. */
const indexes = new WeakMap<readonly object[], Map<string, Known>>();
function indexOf<T extends { id: string }>(list: readonly T[], read: (one: T) => Known): Map<string, Known> {
  let index = indexes.get(list);
  if (!index) {
    index = new Map();
    for (const one of list) index.set(one.id, read(one));
    indexes.set(list, index);
  }
  return index;
}

/**
 * What's known of someone, by id, from what's already here: the floor (as
 * they are right now), the office's members (anyone not on the floor), or
 * your own profile. Nothing is asked of the server for it.
 */
export function useKnown(id: string): Known {
  const floor = useFloor();
  const place = usePlaceIfAny();
  const auth = useAuthIfAny();
  const onFloor = indexOf(floor, (one) => ({ name: one.name, face: one.face, character: one.character })).get(id);
  const member = place
    ? indexOf(place.people, (one) => ({ name: one.displayName, face: one.face, character: one.character, agent: !!one.agent })).get(id)
    : undefined;
  const me = auth?.user?.id === id ? { name: auth.user.displayName, face: auth.user.face, character: auth.user.character } : undefined;
  return {
    // Your own, as you just changed it, before the floor has heard.
    name: me?.name ?? onFloor?.name ?? member?.name,
    face: me?.face ?? onFloor?.face ?? member?.face,
    character: onFloor?.character ?? member?.character ?? me?.character,
    agent: member?.agent,
  };
}

/** Someone's character, by id (useKnown): for the floor's own pictures. */
export function useCharacter(id: string): string | undefined {
  return useKnown(id).character ?? undefined;
}

type AvatarProps = {
  id: string;
  /** Their name, for their initials; looked up by id when it isn't given. */
  name?: string;
  face?: string | null;
  /** Taken and ignored: who someone is off the floor is their picture, not their character. */
  character?: string | null;
  size?: number;
  presence?: PicturePresence | string | null;
  ring?: string;
  speaking?: boolean;
  /** Taken and ignored, from when this was their character. */
  alive?: boolean;
  round?: boolean;
  title?: string;
  className?: string;
};

/** Someone as a picture, everywhere off the floor: their photo, or their initials on their colour. */
export function Avatar({ id, name, face, character: _character, alive: _alive, presence, round, ...rest }: AvatarProps) {
  const known = useKnown(id);
  // Agents are round, people squircles: one look tells them apart.
  return (
    <ProfilePicture
      id={id}
      name={name ?? known.name ?? ""}
      face={face !== undefined ? face : known.face}
      presence={known.agent ? null : presence}
      round={round ?? !!known.agent}
      {...rest}
    />
  );
}

/** The same, for someone known only by id. */
export const AvatarOf = Avatar;

type Person = { id: string; name?: string; displayName?: string; face?: string | null; character?: string | null };

/**
 * Who's in something, at a glance: a few of their pictures, overlapping, then
 * how many in all, as a plain number. Never a "+3" of its own: the number
 * beside the pictures already says it. The number is sized to the pictures.
 */
export function FacesCount({
  people,
  count = people.length,
  size = 24,
  max = 3,
  ring,
  className,
}: {
  people: readonly Person[];
  /** How many in all, when it's more than the people given. */
  count?: number;
  size?: number;
  max?: number;
  ring?: string;
  className?: string;
}) {
  return (
    <span className={cn("inline-flex shrink-0 items-center", className)} style={{ gap: Math.round(size * 0.32) }}>
      <AvatarStack people={people} size={size} max={max} ring={ring} />
      <span className="font-semibold leading-none text-current tabular-nums" style={{ fontSize: size >= 30 ? 14 : size >= 24 ? 13 : 12 }}>
        {count}
      </span>
    </span>
  );
}

/**
 * A few people, overlapping, each set apart by a ring of what's under them
 * (`ring`): who is in a meeting, who is beside you. Anyone given without a
 * name or picture has them looked up by id.
 */
export function AvatarStack({
  people,
  size = 24,
  max = 3,
  ring = "var(--face-ring, var(--ui-card))",
  className,
}: {
  people: readonly Person[];
  size?: number;
  max?: number;
  ring?: string;
  className?: string;
}) {
  const overlap = -Math.round(size * 0.24);
  return (
    <span className={cn("isolate flex shrink-0 items-center", className)}>
      {people.slice(0, max).map((person, index) => (
        // The first on top, so the picture in front is whole and the rest tuck in behind it.
        <span key={person.id} className="relative flex" style={{ zIndex: max - index, marginInlineStart: index ? overlap : undefined }}>
          <Avatar id={person.id} name={person.name ?? person.displayName} face={person.face} size={size} ring={ring} />
        </span>
      ))}
    </span>
  );
}
