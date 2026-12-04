/**
 * The person beside you, between the floor and the page, every frame and
 * outside React: the floor knows where they are (ProximityManager), the page
 * holds what you can do with them, which takes their name tag's place
 * (ProximityOverlay). React only hears who it is and how they are, so it
 * glides with the camera instead of following it a re-render behind.
 */
type Placer = (id: string, x: number, y: number) => void;

let placer: Placer | null = null;
/** How big the actions are on the page, in CSS pixels, so the floor can clear that much room around them. */
let width = 0;
let height = 0;

export function setCardPlacer(next: Placer | null) {
  placer = next;
}

/** Their name tag's centre is at (x, y) on screen, in CSS pixels: the actions go there. */
export function placeCard(id: string, x: number, y: number) {
  placer?.(id, x, y);
}

export function setCardSize(next: { width: number; height: number }) {
  width = next.width;
  height = next.height;
}

export function cardWidth(): number {
  return width;
}

export function cardHeight(): number {
  return height;
}

/**
 * The actions beside someone step out of the way while something plays on
 * them: a wave or a poke, sent or got, from their actions or from a nudge.
 * They go back into the name tag, the tag shows, and they come out again as
 * it ends (`stepBack`, as a poke fades) or after `ms` if it never showed (the
 * room didn't pass it on). The floor asks `isAside` every frame
 * (ProximityManager), so nothing in React has to keep time.
 */
const aside = new Map<string, number>();

export function stepAside(id: string, ms = STEP_ASIDE_MOST_MS) {
  window.clearTimeout(aside.get(id));
  aside.set(id, window.setTimeout(() => aside.delete(id), ms));
}

export function stepBack(id: string) {
  window.clearTimeout(aside.get(id));
  aside.delete(id);
}

export function isAside(id: string): boolean {
  return aside.has(id);
}

/** At most this long for a poke, from the press to the finger fading. */
export const STEP_ASIDE_MOST_MS = 2200;
/** A wave: the hand goes up, waves, and fades (PlayerManager.wave), with the room's round trip. */
export const WAVE_ASIDE_MS = 2100;
