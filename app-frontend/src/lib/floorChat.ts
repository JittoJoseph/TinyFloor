import { useSyncExternalStore } from "react";
import { track } from "web-shared/lib/analytics";

/**
 * Who you're writing to in the small window over the floor (FloorChat), if
 * anyone: opened from beside them on the floor, put away by its close, by
 * opening Chat itself, or by leaving the floor.
 */
let withId: string | null = null;
const listeners = new Set<() => void>();

function set(next: string | null) {
  if (withId === next) return;
  withId = next;
  listeners.forEach((listener) => listener());
}

export const openFloorChat = (id: string) => {
  if (withId !== id) track("floor_chat_opened");
  set(id);
};
export const closeFloorChat = () => set(null);
/** Who the small window is open with, for code outside React. */
export const floorChatWith = () => withId;

/** A conversation in Chat, made small again: it opens in the window as the floor comes back (FloorChat). */
let waiting: string | null = null;
export const openFloorChatOnFloor = (id: string) => {
  track("chat_minimized");
  waiting = id;
};
export function takeFloorChatWaiting(): string | null {
  const id = waiting;
  waiting = null;
  return id;
}

export function useFloorChat(): string | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => withId,
    () => null,
  );
}
