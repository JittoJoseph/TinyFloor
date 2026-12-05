"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { PixelAvatar, type AvatarDirection } from "web-shared/components/PixelAvatar";
import { CharacterBust } from "web-shared/components/CharacterBust";
import { preloadCharacters } from "web-shared/lib/characterSheet";
import { DOOR_CHARACTERS } from "shared-protocol/character";
import { cn } from "web-shared/lib/utils";

/**
 * The blue half of a door (EntryShell): one thing in the middle of it, on a
 * soft squircle tile, and, for a door that lets you choose who you'll be,
 * the looks to choose from under it.
 */
export function DoorScene({ children, below }: { children: ReactNode; below?: ReactNode }) {
  return (
    <div className="flex w-full flex-col items-center">
      {children}
      {below && <div className="mt-5 w-full lg:mt-7">{below}</div>}
    </div>
  );
}

/** The tile itself: lighter than the blue, a hairline edge and a light along its top. */
export function DoorStage({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "squircle relative flex size-[200px] items-center justify-center overflow-hidden rounded-[56px] bg-white/[0.1] shadow-[inset_0_0_0_1px_rgb(255_255_255/0.14),inset_0_1px_0_rgb(255_255_255/0.22),0_30px_60px_-30px_rgb(3_12_64/0.7)] lg:size-[300px] lg:rounded-[84px]",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** Turning on the spot, a quarter at a time: the whole look, front, side, back and side. */
const TURN: AvatarDirection[] = ["down", "right", "up", "left"];
const TURN_MS = 2400;

/** A character on the tile, big, standing on a soft shadow, turning slowly unless motion is reduced. */
export function StageCharacter({ character }: { character: string }) {
  const [turn, setTurn] = useState({ character, at: 0 });
  // A new look starts facing you.
  const at = turn.character === character ? turn.at : 0;
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setInterval(() => setTurn((now) => ({ character, at: now.character === character ? (now.at + 1) % TURN.length : 1 })), TURN_MS);
    return () => window.clearInterval(timer);
  }, [character]);

  return (
    <DoorStage>
      <span aria-hidden className="absolute left-1/2 top-[84%] h-3 w-[26%] -translate-x-1/2 -translate-y-1/2 rounded-[100%] bg-[#04104a]/35 blur-[3px] lg:top-[81%] lg:h-4" />
      <span key={character} className="persona-pop absolute left-1/2 top-[84%] lg:top-[81%]">
        <PixelAvatar character={character} width={96} direction={TURN[at]} className="lg:!w-[128px]" style={{ left: 0, top: 0 }} />
      </span>
    </DoorStage>
  );
}

/** A title's size by how long it is: a short one larger, a long one smaller, never shouting. */
function titleSize(title: string) {
  const length = Array.from(title).length;
  return length <= 16
    ? "text-[30px]/[1.1] lg:text-[44px]/[1.08]"
    : length <= 26
      ? "text-[28px]/[1.1] lg:text-[38px]/[1.1]"
      : "text-[24px]/[1.15] lg:text-[32px]/[1.12]";
}

/**
 * Words on the blue half, where it ends: a title in white and a line under
 * it. Nothing else, and nothing that can be pressed. `faint` while the title
 * is only standing in for one still to be typed.
 */
export function DoorWords({ title, line, faint = false }: { title: string; line: string; faint?: boolean }) {
  return (
    <div className="flex min-h-[132px] w-full flex-col justify-end self-stretch pt-4 text-start lg:pb-2">
      <p
        className={cn(
          "line-clamp-3 break-words font-semibold tracking-[-0.03em] transition-[color,font-size] duration-200",
          titleSize(title),
          faint ? "text-white/40" : "text-white",
        )}
      >
        {title}
      </p>
      <p key={line} className="entry-step mt-2.5 max-w-[36ch] text-balance text-[15px] leading-snug text-white/70 lg:mt-4 lg:text-[17px]">
        {line}
      </p>
    </div>
  );
}

/**
 * An office on the blue half while it's being made (or joined): its name as
 * it's typed and a line for the step (`line`; what an office is for, by
 * default). `unnamed` stands in, faint, until there's a name.
 */
export function OfficeTitle({ name, unnamed, line }: { name: string; unnamed: string; line?: string }) {
  const t = useTranslations("create");
  const typed = name.trim();
  return <DoorWords title={typed || unnamed} line={line ?? t("sceneLine")} faint={!typed} />;
}

/** The width of a look and the gap after it, and how many are drawn either side of the one you're wearing. */
const TILE = 48;
const PITCH = TILE + 10;
const SIDE = 5;

/**
 * The door's looks, a squircle each with the look's head in it, in a row
 * with no ends: the one you're wearing is always in the middle, ringed, and
 * the row goes round past the last look to the first again. Press one, drag
 * the row or use the arrow keys (a radio group) and it slides to the middle.
 */
export function LookPicker({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  const t = useTranslations("entry");
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => void preloadCharacters([...DOOR_CHARACTERS]), []);

  const count = DOOR_CHARACTERS.length;
  const wrap = (at: number) => ((at % count) + count) % count;
  const index = Math.max(0, DOOR_CHARACTERS.indexOf(value));
  // Where the row is, counted without wrapping, so it always slides the short way round.
  const [spot, setSpot] = useState(index);
  let at = spot;
  if (wrap(spot) !== index) {
    let by = index - wrap(spot);
    if (by > count / 2) by -= count;
    if (by < -count / 2) by += count;
    at = spot + by;
    setSpot(at);
  }

  const move = (by: number) => {
    if (!by) return;
    setSpot(at + by);
    onChange(DOOR_CHARACTERS[wrap(at + by)]);
  };

  // Dragged: the row follows the pointer, then settles on the look nearest the middle.
  const [drag, setDrag] = useState(0);
  const press = useRef<{ x: number; moved: boolean } | null>(null);
  const dragged = useRef(false);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    move(event.key === "ArrowRight" ? 1 : -1);
    window.requestAnimationFrame(() => row.current?.querySelector<HTMLElement>("[aria-checked=true]")?.focus());
  };

  const offsets = Array.from({ length: SIDE * 2 + 1 }, (_, i) => i - SIDE);
  const tiles = offsets.map((offset) => {
    const spotOf = at + offset;
    const look = DOOR_CHARACTERS[wrap(spotOf)];
    const picked = offset === 0;
    return (
      <button
        key={spotOf}
        type="button"
        role="radio"
        aria-checked={picked}
        aria-label={`${t("character")} ${wrap(spotOf) + 1}`}
        tabIndex={picked ? 0 : -1}
        // Only the five in the middle can be pressed; the rest are fading out of the row.
        aria-hidden={Math.abs(offset) > 3 || undefined}
        onClick={() => {
          if (dragged.current) return;
          move(offset);
        }}
        className={cn(
          "squircle absolute start-1/2 top-1.5 cursor-pointer rounded-[15px] outline-none focus-visible:ring-2 focus-visible:ring-white/80 motion-safe:transition-[transform,opacity,box-shadow] motion-safe:duration-300 motion-safe:ease-[cubic-bezier(0.22,1,0.36,1)]",
          picked ? "shadow-[0_0_0_2px_#fff]" : "hover:!opacity-100",
          drag !== 0 && "!transition-none",
        )}
        style={{
          width: TILE,
          height: TILE,
          transform: `translateX(${offset * PITCH - TILE / 2 + drag}px)`,
          opacity: picked ? 1 : Math.max(0.35, 0.8 - Math.abs(offset) * 0.1),
        }}
      >
        <CharacterBust character={look} size={TILE} corner={0.31} zoom={0.92} center={28} background="rgb(255 255 255 / 0.14)" />
      </button>
    );
  });

  return (
    <div
      ref={row}
      role="radiogroup"
      aria-label={t("character")}
      dir="ltr"
      onKeyDown={onKeyDown}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        press.current = { x: event.clientX, moved: false };
        dragged.current = false;
      }}
      onPointerMove={(event) => {
        const now = press.current;
        if (!now) return;
        const dx = event.clientX - now.x;
        if (!now.moved && Math.abs(dx) < 6) return;
        if (!now.moved) {
          now.moved = true;
          dragged.current = true;
          event.currentTarget.setPointerCapture(event.pointerId);
        }
        setDrag(dx);
      }}
      onPointerUp={(event) => {
        const now = press.current;
        press.current = null;
        if (!now?.moved) return;
        move(-Math.round((event.clientX - now.x) / PITCH));
        setDrag(0);
      }}
      onPointerCancel={() => {
        press.current = null;
        setDrag(0);
      }}
      className="relative mx-auto h-[60px] w-full max-w-[300px] touch-pan-y select-none overflow-hidden [mask-image:linear-gradient(90deg,transparent,#000_18%,#000_82%,transparent)] lg:max-w-[460px]"
    >
      {tiles}
    </div>
  );
}
