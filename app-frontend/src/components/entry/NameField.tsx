"use client";

import { useRef } from "react";
import { useTranslations } from "next-intl";
import { cn } from "web-shared/lib/utils";
import { CharacterBust } from "web-shared/components/CharacterBust";
import { Field, inputClass } from "./EntryShell";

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
  character,
  autoFocus,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  /** Someone else: another character and a name to go with it. */
  onRoll?: () => void;
  rolls?: number;
  /** Who the name goes on, at the field's start: the face that will wear it. */
  character?: string;
  autoFocus?: boolean;
  className?: string;
}) {
  const t = useTranslations("entry");
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className={className}>
      <Field label={t("yourName")} htmlFor="identity-name">
        <div className="relative">
          {character && (
            <span key={character} className="persona-pop pointer-events-none absolute start-2 top-1/2 -mt-[18px] flex">
              <CharacterBust character={character} size={36} corner={0.3} zoom={0.86} center={27} background="rgb(43 92 242 / 0.12)" />
            </span>
          )}
          <input
            ref={input}
            id="identity-name"
            type="text"
            value={value}
            onChange={(event) => onChange(event.target.value)}
            onFocus={(event) => event.currentTarget.select()}
            placeholder={t("namePlaceholder")}
            className={cn(inputClass, "font-medium placeholder:font-normal", onRoll && "pe-12", character && "h-[52px] ps-[54px]")}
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
              className="squircle absolute end-2 top-1/2 flex size-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-[11px] text-muted-foreground outline-none transition-[color,background-color,transform] hover:bg-foreground/[0.06] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 active:scale-95"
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
export function Shuffle({ className }: { className?: string }) {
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
