import { useSyncExternalStore } from "react";
import { track } from "web-shared/lib/analytics";

/**
 * Someone's desk, pressed: what you can do with them, on their desk
 * (DeskCard), whether they're at it, elsewhere in the office or not in. The
 * floor says whose desk was pressed (SeatManager) and, every frame, where it
 * is on screen; the page holds the card.
 */
export interface DeskCardOf {
  /** Whose desk it is. */
  id: string;
  name: string;
  /** The desk's seat. */
  seat: number;
}

let open: DeskCardOf | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

export function openDeskCard(next: DeskCardOf) {
  if (open && open.id === next.id && open.seat === next.seat) return;
  track("desk_card_opened");
  open = next;
  notify();
}

export function closeDeskCard() {
  if (!open) return;
  open = null;
  notify();
}

export const deskCardOf = () => open;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useDeskCard(): DeskCardOf | null {
  return useSyncExternalStore(subscribe, deskCardOf, () => null);
}

type Placer = (x: number, y: number) => void;
let placer: Placer | null = null;

export function setDeskCardPlacer(next: Placer | null) {
  placer = next;
}

/** The top of the desk is at (x, y) on screen, in CSS pixels: the card stands over it. */
export function placeDeskCard(x: number, y: number) {
  placer?.(x, y);
}
