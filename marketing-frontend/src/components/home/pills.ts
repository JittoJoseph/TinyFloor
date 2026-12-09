import { cn } from "web-shared/lib/utils";

/** A button's shape and type, before its colours. */
export const PILL_SHAPE =
  "inline-flex h-11 items-center justify-center gap-2 whitespace-nowrap rounded-[16px] [corner-shape:squircle] px-5 text-[15px] font-medium transition-[background-color,transform] active:scale-[0.98] sm:h-12 sm:px-6";

/** The main ask: ink on the canvas. */
export const INK = cn(PILL_SHAPE, "bg-foreground text-background hover:bg-foreground/85");

/** The other way in: a quiet fill. */
export const STONE = cn(PILL_SHAPE, "bg-foreground/[0.06] text-foreground hover:bg-foreground/[0.1]");
