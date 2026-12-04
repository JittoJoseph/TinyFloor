"use client";

import { track, trackGoing } from "web-shared/lib/analytics";

/**
 * How long something went on and what happened in it, told once, at its end:
 * a visit to the floor, a call, a meeting, a board, the office popped out.
 * One event for each, never one per step or per second, so walking about all
 * day is a single line in PostHog. Counts and yes/no only: never who with or
 * what was said or drawn.
 *
 * Every one still going when the page goes (a tab closed, a reload) ends then,
 * sent by beacon. A phone that drops a tab in the background without telling
 * it loses that one.
 */

type Value = string | number | boolean | null;

interface Stretch {
  started: number;
  /** Time the tab was out of sight, so far, and since when it has been. */
  hidden: number;
  hiddenSince: number | null;
  props: Record<string, Value>;
}

const open = new Map<string, Stretch>();

const hiddenNow = () => typeof document !== "undefined" && document.visibilityState === "hidden";
const minutes = (ms: number) => Math.round(ms / 6000) / 10;

/** Starts one; one already going under the name ends first. */
export function begin(event: string, props: Record<string, Value> = {}) {
  if (open.has(event)) end(event);
  watch();
  open.set(event, { started: Date.now(), hidden: 0, hiddenSince: hiddenNow() ? Date.now() : null, props: { ...props } });
}

export const going = (event: string) => open.has(event);

/** Counts something that happened in it. */
export function tally(event: string, key: string, by = 1) {
  const stretch = open.get(event);
  if (stretch) stretch.props[key] = ((stretch.props[key] as number) || 0) + by;
}

/** Notes something about it: the last word wins. */
export function note(event: string, key: string, value: Value) {
  const stretch = open.get(event);
  if (stretch) stretch.props[key] = value;
}

/** Keeps the highest of what it's told, such as the most people at once. */
export function peak(event: string, key: string, value: number) {
  const stretch = open.get(event);
  if (stretch && value > ((stretch.props[key] as number) || 0)) stretch.props[key] = value;
}

/** Ends it and tells PostHog: how long, how much of that the tab was in sight, and what was counted. */
export function end(event: string, props: Record<string, Value> = {}, leaving = false) {
  const stretch = open.get(event);
  if (!stretch) return;
  open.delete(event);
  const now = Date.now();
  const hidden = stretch.hidden + (stretch.hiddenSince === null ? 0 : now - stretch.hiddenSince);
  const all = { ...stretch.props, ...props, minutes: minutes(now - stretch.started), minutes_seen: minutes(now - stretch.started - hidden) };
  if (leaving) trackGoing(event, { ...all, page_closed: true });
  else track(event, all);
}

let watching = false;

function watch() {
  if (watching || typeof window === "undefined") return;
  watching = true;
  document.addEventListener("visibilitychange", () => {
    const now = Date.now();
    for (const stretch of open.values()) {
      if (hiddenNow()) stretch.hiddenSince ??= now;
      else if (stretch.hiddenSince !== null) {
        stretch.hidden += now - stretch.hiddenSince;
        stretch.hiddenSince = null;
      }
    }
  });
  window.addEventListener("pagehide", () => {
    for (const event of [...open.keys()]) end(event, {}, true);
  });
}
