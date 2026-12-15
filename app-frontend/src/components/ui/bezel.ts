/**
 * The app's bold surface, taken from its shell: a black bezel, the way the
 * rail frames the view, with a panel set into it. Whatever sits on the bezel itself wears the dark theme
 * in either theme (`onBezel`), so every token reads as light on black.
 */
export const bezel =
  "bg-[#09090a] shadow-[0_30px_70px_-34px_rgb(0_0_0/0.6)] dark:bg-black dark:shadow-[0_0_0_1px_rgb(255_255_255/0.07),0_30px_70px_-34px_rgb(0_0_0/0.8)]";

/** Anything laid on the bezel: the dark theme's tokens, and faces ringed in black. */
export const onBezel = "dark text-foreground [--face-ring:#09090a]";

/** The panel set into a bezel: the theme's own card, with what it asks inside. */
export const bezelPanel = "bg-card [--face-ring:var(--ui-card)]";

/**
 * A prompt at the top of the floor or a stage, just under its edge: the
 * bezel, as a squircle, everything in it on one grid (8 in from its edge, keys
 * 36 tall with corners its own less those 8).
 */
export const island = `${bezel} ${onBezel} squircle rounded-[22px]`;
/** What separates faces in an island: its own black. */
export const ISLAND_RING = "#09090a";

/**
 * A prompt over the floor (the meeting room's, a nudge): the dock's own
 * surface, its card and hairline, but solid, so the floor doesn't show through.
 */
export const floorCard = "on-floor squircle border border-border bg-card text-foreground shadow-float [--face-ring:var(--ui-card)]";

/**
 * The bar under a meeting: the theme's own card, with its hairline and soft
 * shadow, so it sits in the page in either theme instead of a black slab on a light one.
 */
export const dock = "border border-border bg-card text-foreground shadow-float [--face-ring:var(--ui-card)]";
