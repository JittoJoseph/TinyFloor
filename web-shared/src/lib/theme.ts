"use client";

import { useSyncExternalStore } from "react";
import { THEME_KEY as KEY } from "./theme-script";
import { track } from "./analytics";

export type ThemeChoice = "system" | "light" | "dark";

const listeners = new Set<() => void>();

function read(): ThemeChoice {
  try {
    const stored = localStorage.getItem(KEY);
    return stored === "light" || stored === "dark" ? stored : "system";
  } catch {
    return "system";
  }
}

function prefersDark() {
  return typeof matchMedia !== "undefined" && matchMedia("(prefers-color-scheme: dark)").matches;
}

/** Screens open that have one look whatever the theme (the office editor): light while any is. */
let lightHeld = 0;

/** Puts the app's classes on <html> for the current choice. */
export function applyTheme(choice: ThemeChoice = current ?? read()) {
  const root = document.documentElement.classList;
  root.add("app");
  root.toggle("dark", !lightHeld && (choice === "dark" || (choice === "system" && prefersDark())));
}

/** Light while a screen that's only light is open; what it gives back puts the theme back. */
export function holdLight(): () => void {
  lightHeld++;
  applyTheme();
  return () => {
    lightHeld--;
    applyTheme();
  };
}

/** Leaving the app for the landing pages: they have one theme, for now. */
export function clearTheme() {
  document.documentElement.classList.remove("app", "dark");
}

/** Sets the theme; `from` says where it was picked, for analytics (settings, you_menu, site). */
export function setTheme(choice: ThemeChoice, from?: string) {
  if (from && choice !== (current ?? read())) track("theme_changed", { theme: choice, from });
  try {
    if (choice === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, choice);
  } catch {
    // Private windows: the choice lasts as long as the page.
  }
  current = choice;
  applyTheme(choice);
  listeners.forEach((listener) => listener());
}

let current: ThemeChoice | null = null;

function subscribe(listener: () => void) {
  listeners.add(listener);
  const media = matchMedia("(prefers-color-scheme: dark)");
  const onSystem = () => (current ?? read()) === "system" && applyTheme("system");
  media.addEventListener("change", onSystem);
  return () => {
    listeners.delete(listener);
    media.removeEventListener("change", onSystem);
  };
}

export function useTheme(): ThemeChoice {
  return useSyncExternalStore(
    subscribe,
    () => (current ??= read()),
    () => "system",
  );
}
