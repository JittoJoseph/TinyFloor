// Shared motion tokens. Easing curves mirror the CSS custom properties in
// globals.css; springs are the canonical physics used across components.
// Strong custom variants — defaults like `ease-in`/`ease-out` feel weak.

export const EASE_OUT = [0.16, 1, 0.3, 1] as const;
export const EASE_IN_OUT = [0.77, 0, 0.175, 1] as const;

/** Press feedback on buttons and other tappable surfaces. */
export const SPRING_PRESS = {
  type: "spring",
  stiffness: 500,
  damping: 30,
  mass: 0.6,
} as const;

/** Content swaps — label/icon slots trading places inside a control. */
export const SPRING_SWAP = {
  type: "spring",
  stiffness: 460,
  damping: 30,
  mass: 0.55,
} as const;

/** Overlay panel entrances — modals and sheets summoned by pointer. */
export const SPRING_PANEL = {
  type: "spring",
  stiffness: 420,
  damping: 40,
  mass: 0.5,
} as const;

/** Shared-layout glides — pills, indicators and panels morphing between positions. */
export const SPRING_LAYOUT = {
  type: "spring",
  stiffness: 360,
  damping: 32,
  mass: 0.6,
} as const;

/**
 * A meeting's cards gliding to new places (MeetingStage): slower than a
 * pill, since whole cards cross the screen, and settling without a bounce.
 */
export const SPRING_STAGE = {
  type: "spring",
  visualDuration: 0.42,
  bounce: 0,
} as const;

/**
 * SPRING_STAGE as a CSS easing, for cards the browser moves itself (Element.animate): the same
 * spring (no bounce, critically damped: 1 - (1 + wt)e^-wt, with w from its visual duration), sampled.
 */
const STAGE_W = (2 * Math.PI) / (SPRING_STAGE.visualDuration * 1.2);
export const STAGE_GLIDE_MS = Math.round((9 / STAGE_W) * 1000);
export const STAGE_GLIDE_EASE =
  typeof CSS !== "undefined" && CSS.supports("transition-timing-function", "linear(0, 1)")
    ? `linear(${Array.from({ length: 33 }, (_, i) => {
        const t = (i / 32) * (STAGE_GLIDE_MS / 1000);
        return Number((1 - (1 + STAGE_W * t) * Math.exp(-STAGE_W * t)).toFixed(4));
      })
        .map((v, i, all) => (i === all.length - 1 ? 1 : v))
        .join(", ")})`
    : "cubic-bezier(0.2, 0.8, 0.2, 1)";
