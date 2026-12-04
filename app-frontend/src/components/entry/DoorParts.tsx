"use client";

import { OfficeMark as LetterMark } from "@/components/app/OfficeMark";
import { Logo } from "web-shared/components/app/Logo";

/** The lobby is TinyFloor's own place, so it wears the logo. */
export function LobbyMark() {
  return (
    <span className="inline-flex" aria-hidden>
      <Logo size={56} className="block" />
    </span>
  );
}

/** An office's mark, the one it has on the rail: its first letter on a quiet tile. */
export function OfficeMark({ name }: { name: string }) {
  return <LetterMark name={name} size={56} />;
}
