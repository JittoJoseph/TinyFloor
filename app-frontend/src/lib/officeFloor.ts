import { useSyncExternalStore } from "react";
import { CAMPUS, FLOOR, setOfficeFloor, type Floor } from "shared-protocol/map";
import { api } from "web-shared/lib/api";

/**
 * Which floor the office you're in is on: Campus, or its own once an admin
 * has published a layout (the office editor). Loaded before the floor is
 * drawn (RoomView), and again when the room says the office moved onto a new
 * one (MessageHandler, the floor message), so the floor changes in place.
 */
let office: string | null = null;
let version = 0;
const listeners = new Set<() => void>();
/** Each office's floor at a version, fetched once. */
const fetched = new Map<string, Promise<{ version: number; floor: Floor | null }>>();

function fetchFloor(officeId: string, at: number): Promise<{ version: number; floor: Floor | null }> {
  const key = `${officeId}@${at}`;
  let started = fetched.get(key);
  if (!started) {
    started = api.officeFloor(officeId).then(
      (answer) => ({ version: answer.version, floor: answer.version ? (answer.floor as Floor) : null }),
      (error) => {
        fetched.delete(key);
        throw error;
      },
    );
    fetched.set(key, started);
  }
  return started;
}

/** The floor this office is on at that version (0: Campus), without moving onto it. */
export async function officeFloorAt(officeId: string | null, at: number): Promise<{ version: number; floor: Floor }> {
  if (!officeId || !at) return { version: 0, floor: CAMPUS };
  const answer = await fetchFloor(officeId, at);
  return { version: answer.version, floor: answer.floor ?? CAMPUS };
}

/** Moves onto a floor: everything that reads the floor reads this one from now. */
export function moveOntoFloor(officeId: string | null, at: number, floor: Floor): void {
  office = officeId;
  version = at;
  if (FLOOR === floor) return;
  setOfficeFloor(floor === CAMPUS ? null : floor);
  listeners.forEach((listener) => listener());
}

/** Before the floor is drawn: the office's own floor, or Campus (the lobby, the demo office, an office without its own). */
export async function enterFloor(officeId: string | null, at: number): Promise<void> {
  const { version: now, floor } = await officeFloorAt(officeId, at);
  moveOntoFloor(officeId, now, floor);
}

export const floorOffice = () => office;
export const floorVersion = () => version;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The floor as it is now, for a screen that draws it (the radar). */
export function useOfficeFloor(): Floor {
  return useSyncExternalStore(subscribe, () => FLOOR, () => CAMPUS);
}
