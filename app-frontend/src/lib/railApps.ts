"use client";

import { useSyncExternalStore } from "react";
import { calendarAvailable, useCalendar } from "@/lib/calendar";

/** What can be added to the rail, beyond the places every office has. */
export type RailApp = "calendar";

/** Apps there are to add here, in the order they sit on the rail. */
export const RAIL_APPS: RailApp[] = calendarAvailable ? ["calendar"] : [];

const KEY = "tinyfloor:rail-apps";
const listeners = new Set<() => void>();
let cache: { raw: string | null; value: RailApp[] | null } = { raw: null, value: null };

/** What you chose, or null if you never have. Kept in this browser: it's your rail, the same in every office. */
function read(): RailApp[] | null {
  const raw = typeof window === "undefined" ? null : window.localStorage.getItem(KEY);
  if (raw === cache.raw) return cache.value;
  let value: RailApp[] | null = null;
  try {
    const parsed = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed)) value = parsed.filter((one): one is RailApp => (RAIL_APPS as string[]).includes(one));
  } catch {
    value = null;
  }
  cache = { raw, value };
  return value;
}

function write(next: RailApp[]) {
  window.localStorage.setItem(KEY, JSON.stringify(next));
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => event.key === KEY && listener();
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
};

/**
 * The apps on your rail. Until you choose, Calendar is there if your Google
 * Calendar is connected, so nobody who uses it loses it.
 */
export function useRailApps(): RailApp[] {
  const chosen = useSyncExternalStore(subscribe, read, () => null);
  const calendar = useCalendar();
  if (chosen) return chosen;
  return calendarAvailable && calendar.status === "on" ? ["calendar"] : [];
}

export const railApps = {
  add(app: RailApp, now: RailApp[]) {
    if (!now.includes(app)) write(RAIL_APPS.filter((one) => one === app || now.includes(one)));
  },
  remove(app: RailApp, now: RailApp[]) {
    write(now.filter((one) => one !== app));
  },
};
