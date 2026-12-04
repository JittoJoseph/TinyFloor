"use client";

import { useEffect, useRef, type KeyboardEvent } from "react";
import { useTranslations } from "next-intl";
import { ChevronLeft, ChevronRight } from "web-shared/components/ui/icons";
import { PixelAvatar } from "web-shared/components/PixelAvatar";
import { preloadCharacters } from "web-shared/lib/characterSheet";
import { DOOR_CHARACTERS } from "shared-protocol/character";
import { cn } from "web-shared/lib/utils";
import { Field, inputClass } from "./EntryShell";

/**
 * Who you'll be on the floor, at a door: your character standing in a corner
 * of a room, three times the art's size, with arrows either side to step
 * through the door's looks (the arrow keys too, once it has focus). A new one
 * settles in with the same small motion as a roll. Anything more is in the
 * creator, once inside.
 */
export function PersonaStage({ character, onCharacter, ready = true, className }: { character: string; onCharacter: (next: string) => void; ready?: boolean; className?: string }) {
  const t = useTranslations("entry");
  const at = DOOR_CHARACTERS.indexOf(character);
  const step = (by: number) => onCharacter(DOOR_CHARACTERS[((at < 0 ? 0 : at) + by + DOOR_CHARACTERS.length) % DOOR_CHARACTERS.length]);

  // All of them, so stepping through never waits on a picture.
  useEffect(() => void preloadCharacters([...DOOR_CHARACTERS]), []);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    step((event.key === "ArrowRight") !== rtl ? 1 : -1);
  };

  return (
    <div
      role="group"
      aria-label={t("character")}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className={cn("squircle relative h-[196px] select-none overflow-hidden rounded-[24px] border border-border bg-[color-mix(in_oklab,var(--ui-muted)_70%,var(--ui-card))] outline-none", className)}
    >
      {/* The floor, from the skirting down: planks, seams staggered row by row. */}
      <span
        aria-hidden
        className="absolute inset-x-0 bottom-0 top-[64%] bg-[color-mix(in_oklab,var(--ui-muted)_82%,var(--ui-foreground)_8%)]"
        style={{
          backgroundImage: [
            "repeating-linear-gradient(180deg, transparent 0 15px, color-mix(in oklab, var(--ui-foreground) 10%, transparent) 15px 16px)",
            "repeating-linear-gradient(90deg, transparent 0 63px, color-mix(in oklab, var(--ui-foreground) 7%, transparent) 63px 64px)",
          ].join(","),
        }}
      />
      <span aria-hidden className="absolute inset-x-0 top-[64%] h-2 -translate-y-full border-b border-[color-mix(in_oklab,var(--ui-foreground)_12%,transparent)] bg-[color-mix(in_oklab,var(--ui-muted)_70%,var(--ui-foreground)_9%)]" />
      <span aria-hidden className="absolute left-1/2 top-[87%] h-3 w-16 -translate-x-1/2 -translate-y-1/2 rounded-[100%] bg-black/20 blur-[2px]" />
      {ready && (
        <span key={character} className="persona-pop absolute inset-0">
          <PixelAvatar character={character} width={96} style={{ left: "50%", top: "87%" }} />
        </span>
      )}

      <StageArrow label={t("previousCharacter")} onClick={() => step(-1)} className="start-3">
        <ChevronLeft className="rtl:rotate-180" />
      </StageArrow>
      <StageArrow label={t("nextCharacter")} onClick={() => step(1)} className="end-3">
        <ChevronRight className="rtl:rotate-180" />
      </StageArrow>
    </div>
  );
}

function StageArrow({ label, onClick, className, children }: { label: string; onClick: () => void; className: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn(
        "absolute top-1/2 flex size-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-border bg-card text-foreground shadow-[0_1px_2px_rgb(0_0_0/0.08)] outline-none transition-[background-color,transform] hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/60 active:scale-90 [&_svg]:size-[18px]",
        className,
      )}
    >
      {children}
    </button>
  );
}

/**
 * The name people will see, at a door: an ordinary field with its label, and
 * (on the demo's door) a button at its end for someone else entirely. An
 * offered name is selected as it's focused, so typing replaces it.
 */
export function NameField({
  value,
  onChange,
  onRoll,
  rolls = 0,
  autoFocus,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  /** Someone else: another character and a name to go with it. */
  onRoll?: () => void;
  rolls?: number;
  autoFocus?: boolean;
  className?: string;
}) {
  const t = useTranslations("entry");
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className={className}>
      <Field label={t("yourName")} htmlFor="identity-name">
        <div className="relative">
          <input
            ref={input}
            id="identity-name"
            type="text"
            value={value}
            onChange={(event) => onChange(event.target.value)}
            onFocus={(event) => event.currentTarget.select()}
            placeholder={t("namePlaceholder")}
            className={cn(inputClass, "font-medium placeholder:font-normal", onRoll && "pe-11")}
            maxLength={30}
            autoFocus={autoFocus}
            autoComplete="nickname"
            spellCheck={false}
          />
          {onRoll && (
            <button
              type="button"
              onClick={onRoll}
              aria-label={t("anotherName")}
              title={t("anotherName")}
              className="squircle absolute end-1 top-1/2 flex size-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-[11px] text-muted-foreground outline-none transition-[color,background-color,transform] hover:bg-foreground/[0.06] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 active:scale-95"
            >
              <Shuffle key={rolls} className={cn("size-[18px]", rolls > 0 && "shuffle-draw")} />
            </button>
          )}
        </div>
      </Field>
    </div>
  );
}

/** Two arrows crossing: someone else. Each roll draws them again (shared.css). */
function Shuffle({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={className}>
      <path pathLength={1} d="M2 18h1.4c1.3 0 2.5-.6 3.3-1.7l6.1-8.6c.7-1.1 2-1.7 3.3-1.7H22" />
      <path pathLength={1} d="m18 2 4 4-4 4" />
      <path pathLength={1} d="M2 6h1.9c1.5 0 2.9.9 3.6 2.2" />
      <path pathLength={1} d="m18 14 4 4-4 4" />
      <path pathLength={1} d="M12.3 15.4l.5.8c.7 1.1 2 1.8 3.3 1.8H22" />
    </svg>
  );
}
