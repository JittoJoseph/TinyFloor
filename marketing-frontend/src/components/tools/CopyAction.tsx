"use client";

import { useEffect, useRef, useState } from "react";
import { INK, STONE } from "@/components/home/pills";

// Keep the shared app icon registry out of these small standalone forms.
export function CopyAction({ text, labels, secondary }: {
  text: string;
  labels: { copy: string; copied: string };
  secondary?: boolean;
}) {
  const [last, setLast] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copied = last === text;

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setLast(text);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setLast(null), 1800);
    } catch {
      // The output remains selectable if clipboard access is denied.
    }
  }

  return (
    <button type="button" onClick={copy} className={`${secondary ? STONE : INK} cursor-pointer`} aria-live="polite">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="size-4" aria-hidden>
        {copied ? <path d="m4 12 5 5L20 6" /> : (
          <>
            <rect x="8" y="8" width="13" height="13" rx="3" />
            <path d="M15 5a3 3 0 0 0-2.83-2H6a3 3 0 0 0-3 3v6a3 3 0 0 0 2 2.83" />
          </>
        )}
      </svg>
      {copied ? labels.copied : labels.copy}
    </button>
  );
}
