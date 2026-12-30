"use client";

import { COMET_BOX, COMET_DOTS } from "@/lib/comet";
import { usePrefs } from "@/lib/prefs";
import { cn } from "web-shared/lib/utils";

/** An agent at work (lib/comet), in the colour of the text around it; still for whoever asked for less motion. */
export function Comet({ size = 16, className }: { size?: number; className?: string }) {
  const { reduceMotion } = usePrefs();
  return (
    <svg
      viewBox={COMET_BOX}
      width={size}
      height={size}
      fill="currentColor"
      aria-hidden
      data-still={reduceMotion || undefined}
      className={cn("comet shrink-0", className)}
      dangerouslySetInnerHTML={{ __html: COMET_DOTS }}
    />
  );
}
