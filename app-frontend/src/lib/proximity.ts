/**
 * The person beside you, between the floor and the page, every frame and
 * outside React: the floor knows where they are (ProximityManager), the page
 * holds what you can do with them, which takes their name tag's place
 * (ProximityOverlay). React only hears who it is and how they are, so it
 * glides with the camera instead of following it a re-render behind.
 */
type Placer = (id: string, x: number, y: number) => void;

let placer: Placer | null = null;
/** How wide the actions are on the page, in CSS pixels, so the floor can clear that much room around them. */
let width = 0;

export function setCardPlacer(next: Placer | null) {
  placer = next;
}

/** Their name tag's centre is at (x, y) on screen, in CSS pixels: the actions go there. */
export function placeCard(id: string, x: number, y: number) {
  placer?.(id, x, y);
}

export function setCardWidth(next: number) {
  width = next;
}

export function cardWidth(): number {
  return width;
}

/** Asks the actions beside someone to step out of the way a moment (ProximityOverlay). */
export const STEP_ASIDE_EVENT = "proximityStepAside";
/** The poke on someone is fading: the actions beside them come back. */
export const POKE_FADING_EVENT = "proximityPokeFading";

/**
 * A poke plays on their shoulders, where the actions sit: they step aside
 * while it does (the round trip to the room, and the finger's jabs) and come
 * back as it fades (pokeFading), or after `STEP_ASIDE_MOST_MS` if it never
 * showed (the room didn't pass it on).
 */
export function stepAside(id: string) {
  window.dispatchEvent(new CustomEvent(STEP_ASIDE_EVENT, { detail: { id } }));
}

export function pokeFading(id: string) {
  window.dispatchEvent(new CustomEvent(POKE_FADING_EVENT, { detail: { id } }));
}

export const STEP_ASIDE_MOST_MS = 2200;
