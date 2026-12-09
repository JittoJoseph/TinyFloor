"use client";

import { useEffect, useSyncExternalStore } from "react";

/*
 * What the desktop app's title bar says (shell/TitleBar.tsx): the office
 * you're in, and in chat the conversation, as "Acme · #design". Pages set
 * their part while they're shown; the bar reads the two joined.
 */

const parts = { place: "", detail: "" };
let title = "";
const listeners = new Set<() => void>();

function set(key: keyof typeof parts, value: string) {
  parts[key] = value;
  title = [parts.place, parts.detail].filter(Boolean).join(" · ");
  listeners.forEach((listener) => listener());
}

function useSet(key: keyof typeof parts, value: string | undefined) {
  useEffect(() => {
    set(key, value ?? "");
    return () => set(key, "");
  }, [key, value]);
}

/** The office (or the demo office) you're in. */
export const useWindowPlace = (name: string | undefined) => useSet("place", name);
/** Where in it, after the office's name: a channel or a person in chat. */
export const useWindowDetail = (text: string | undefined) => useSet("detail", text);

export function useWindowTitle(): string {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => title,
    () => "",
  );
}
