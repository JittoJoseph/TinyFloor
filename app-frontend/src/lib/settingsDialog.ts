"use client";

import { useSyncExternalStore } from "react";
import { track } from "web-shared/lib/analytics";

export type SettingsSection = "profile" | "signin" | "calendar" | "general" | "media" | "notifications" | "accessibility" | "office" | "plan";
export const SETTINGS_SECTIONS: SettingsSection[] = ["profile", "signin", "calendar", "general", "media", "notifications", "accessibility", "office", "plan"];

interface State {
  open: boolean;
  /** The section asked for when it opened; null opens the first of yours. */
  section: SettingsSection | null;
  /** Counts each opening, so a section asked for again takes over from one picked by hand. */
  opened: number;
}

const CLOSED: State = { open: false, section: null, opened: 0 };
let state = CLOSED;
const listeners = new Set<() => void>();

function set(next: State) {
  state = next;
  listeners.forEach((listener) => listener());
}

/**
 * Settings, as a window over wherever you are: the rail's gear, the office
 * menu, your menu and the plan's prompts all open it, at the section they mean.
 * Nothing moves behind it, so the floor, a call or a chat carries on.
 */
export const settingsDialog = {
  /** `from` is where it was opened, for analytics: rail, office_menu, you_menu, people, plan_bar, plans, link. */
  open(section?: SettingsSection | null, from = "other") {
    if (!state.open) track("settings_opened", { section: section ?? "default", from });
    set({ open: true, section: section ?? null, opened: state.opened + 1 });
  },
  close() {
    set({ ...state, open: false });
  },
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useSettingsDialog() {
  return useSyncExternalStore(subscribe, () => state, () => CLOSED);
}

export const isSettingsSection = (value: string): value is SettingsSection => (SETTINGS_SECTIONS as string[]).includes(value);
