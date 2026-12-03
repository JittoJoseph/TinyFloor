import { useSyncExternalStore } from "react";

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

export const openFloorChat = (id: string) => set(id);
export const closeFloorChat = () => set(null);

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
