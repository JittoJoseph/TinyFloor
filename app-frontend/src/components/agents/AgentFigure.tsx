"use client";

import type { ReactNode } from "react";
import { PixelAvatar } from "web-shared/components/PixelAvatar";
import { cn } from "web-shared/lib/utils";

/** How much of a character drawn `width` wide stands above its feet: the head's top, near enough for every look. */
const TALL = 80 / 56;

/**
 * An agent standing on the blue: its character, its shadow, and over its head
 * the tag it wears on the floor (SceneLabel), drawn larger: the mark first,
 * where a person's tag has its status dot, then the name, and a short point
 * down at the head. Placed by its feet (`className` sets where they are).
 */
export function AgentFigure({
  character,
  width,
  name,
  lead,
  faint = false,
  pop,
  className,
}: {
  character: string;
  width: number;
  name: ReactNode;
  /** The tool's mark, or a spinner while it isn't here yet; nothing before there's a tool. */
  lead?: ReactNode;
  /** Not here yet: the character a little see-through. */
  faint?: boolean;
  /** Changing it plays the arrival again (a new look). */
  pop?: string;
  className?: string;
}) {
  return (
    <span aria-hidden className={cn("absolute left-1/2 h-0 w-0", className)}>
      <span className="absolute left-0 top-0 h-2.5 w-12 -translate-x-1/2 -translate-y-1/2 rounded-[100%] bg-[#04104a]/35 blur-[3px]" />
      <span
        key={pop}
        className={cn("persona-pop absolute left-0 top-0 transition-opacity duration-500", faint && "opacity-55")}
      >
        <PixelAvatar character={character} width={width} direction="down" style={{ left: 0, top: 0 }} />
      </span>
      <span className="absolute left-0 flex -translate-x-1/2 justify-center" style={{ bottom: Math.round(width * TALL) + 9 }}>
        <span className="squircle relative inline-flex h-7 max-w-[13rem] items-center gap-1.5 whitespace-nowrap rounded-[10px] bg-[#1b1b20] px-2.5 text-[13px] font-medium text-white shadow-[0_2px_6px_rgb(4_16_74/0.3)]">
          {lead && <span className="flex size-3.5 shrink-0 items-center justify-center [&_svg]:size-3.5">{lead}</span>}
          <span className="truncate">{name}</span>
          <span className="absolute -bottom-[3px] left-1/2 size-2 -translate-x-1/2 rotate-45 rounded-[1.5px] bg-[#1b1b20]" />
        </span>
      </span>
    </span>
  );
}
