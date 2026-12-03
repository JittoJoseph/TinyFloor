"use client";

import { Avatar } from "web-shared/components/Avatar";
import { cn } from "web-shared/lib/utils";
import { usePlaceIfAny } from "@/components/app/place";
import { useAuthIfAny } from "@/contexts/AuthContext";
import { useFloor } from "@/lib/floor";

/** Someone as a picture, everywhere: their character in their colour (web-shared's Avatar). */
export { Avatar };

/** Characters by id, made once for each list of people (a new list is a new array): a lookup, not a search, per avatar. */
const indexes = new WeakMap<readonly { id: string; character?: string | null }[], Map<string, string>>();
function indexOf(list: readonly { id: string; character?: string | null }[]): Map<string, string> {
  let index = indexes.get(list);
  if (!index) {
    index = new Map();
    for (const one of list) if (one.character) index.set(one.id, one.character);
    indexes.set(list, index);
  }
  return index;
}

/**
 * Someone's character, by id, from what's already here: the floor (as they
 * look right now), the office's members (anyone not on the floor), or your
 * own profile. Nothing is asked of the server for it.
 */
export function useCharacter(id: string): string | undefined {
  const floor = useFloor();
  const place = usePlaceIfAny();
  const auth = useAuthIfAny();
  return indexOf(floor).get(id) ?? (place ? indexOf(place.people).get(id) : undefined) ?? (auth?.user?.id === id ? auth.user.character : undefined);
}

/** The same, for someone known only by id (useCharacter). */
export function AvatarOf({ id, ...rest }: Omit<Parameters<typeof Avatar>[0], "character">) {
  return <Avatar id={id} character={useCharacter(id)} {...rest} />;
}

/**
 * Who's in something, at a glance: a few of their faces, overlapping, then how
 * many in all, as a plain number. Never a "+3" in a circle of its own: the
 * number beside the faces already says it. The number is sized to the faces.
 */
export function FacesCount({
  people,
  count = people.length,
  size = 24,
  max = 3,
  ring,
  className,
}: {
  people: readonly { id: string; character?: string | null }[];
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
      <span className="font-semibold tabular-nums leading-none text-current" style={{ fontSize: size >= 30 ? 14 : size >= 24 ? 13 : 12 }}>
        {count}
      </span>
    </span>
  );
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
      {people.slice(0, max).map((person, index) => {
        // The first on top, so the face in front is whole and the rest tuck in behind it.
        return (
          <span key={person.id} className="relative" style={{ zIndex: max - index, marginInlineStart: index ? overlap : undefined }}>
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
