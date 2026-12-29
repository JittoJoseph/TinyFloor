import type { AdminAnalytics, AdminTeam } from "web-shared/lib/api";

/*
 * The sums behind the admin's graphs. Every list of days runs oldest first
 * and ends today, in UTC, which isn't over: it's drawn as "so far", and left
 * out when a stretch of days is compared with the one before.
 */

export const DAY_MS = 86_400_000;

/** How far back the graphs go. */
export const RANGES = [7, 30, 90] as const;
export type Range = (typeof RANGES)[number];

/** The first whole days time on the floors was counted, and calls on them. */
export const FLOOR_SINCE = "2026-09-18";
export const CALLS_SINCE = "2026-10-12";

export const sum = (numbers: number[]) => numbers.reduce((total, one) => total + one, 0);

/** Minutes as people say them: "36 min", "1.4 h", "1,346 h". */
export function time(minutes: number): string {
  const [value, unit] = timeParts(minutes);
  return `${value} ${unit}`;
}
export function timeParts(minutes: number): [string, "min" | "h"] {
  if (minutes > 0 && minutes < 60) return [String(Math.round(minutes)), "min"];
  const hours = minutes / 60;
  return [hours.toLocaleString("en-US", { maximumFractionDigits: hours < 10 ? 1 : 0 }), "h"];
}

/** The same, where none reads better as a word. */
export const timeOrNone = (minutes: number) => (minutes > 0 ? time(minutes) : "None");

export const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;

/** A day's name; the admin is in English, like the rest of its words. */
export const dayName = (day: string, options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" }) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { ...options, timeZone: "UTC" });
export const longDay = (day: string) => dayName(day, { weekday: "long", month: "short", day: "numeric" });

/** The day of the week, from Monday (0) to Sunday (6). */
export const weekday = (day: string) => (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7;

export interface Change {
  now: number;
  before: number;
}

/**
 * The last `range` whole days against as many before them; nothing where the
 * days before weren't all counted (`since`), or the office wasn't made yet.
 */
export function change(days: string[], values: number[], range: Range, since = ""): Change | null {
  const from = days.length - 1 - 2 * range;
  if (from < 0 || days[from] < since) return null;
  return { now: sum(values.slice(-range - 1, -1)), before: sum(values.slice(from, -range - 1)) };
}

/** An office with a number for each day, as the page draws it. */
export interface Team extends AdminTeam {
  /** Which day it was made: below 0 when that's before the days shown. */
  made: number;
  here: number[];
  talking: number[];
  peak: number[];
  people: number[];
}

export function teamsOf({ days, teams, used }: AdminAnalytics): Team[] {
  const start = Date.parse(`${days[0]}T00:00:00Z`);
  const none = () => days.map(() => 0);
  const all = teams.map((team) => ({ ...team, made: Math.floor((team.createdAt - start) / DAY_MS), here: none(), talking: none(), peak: none(), people: none() }));
  for (const [team, day, here, talking, peak, people] of used) {
    all[team].here[day] = here;
    all[team].talking[day] = talking;
    all[team].peak[day] = peak;
    all[team].people[day] = people;
  }
  return all;
}

const daysUsed = (team: Team) => team.here.filter(Boolean).length;

/** Slowing down: in use on three days or more, and in the last week for less than half the time of the week before. */
export function isQuiet(team: Team): boolean {
  const week = sum(team.here.slice(-8));
  const before = sum(team.here.slice(-15, -8));
  return daysUsed(team) >= 3 && before >= 60 && week < before / 2;
}

/** How an office is doing, in a few words; `quiet` when it's one to look at. */
export function standingOf(team: Team, days: string[]): { text: string; quiet: boolean } {
  const last = team.here.findLastIndex((minutes) => minutes > 0);
  const ago = days.length - 1 - last;
  const paying = team.standing === "paying" ? "Paying" : team.standing === "given" ? "Given Pro" : null;
  const say = (text: string, quiet = false) => ({ text: paying ? `${paying} · ${text[0].toLowerCase()}${text.slice(1)}` : text, quiet });
  if (last < 0) return say(team.made > days.length - 92 ? "Not used yet" : "Not used lately");
  if (isQuiet(team)) return say(ago > 1 ? `Quiet for ${ago} days` : "Under half of last week", true);
  if (ago > 7) return say(`Last used ${dayName(days[last])}`);
  if (team.made > days.length - 8) return say("New this week");
  if (paying) return { text: paying, quiet: false };
  if (team.standing === "trial" && team.trialEndsAt) {
    const start = Date.parse(`${days[days.length - 1]}T00:00:00Z`);
    return say(`Trial, ${plural(Math.max(1, Math.round((team.trialEndsAt - start) / DAY_MS)), "day")} left`);
  }
  return say("Free");
}

/** How dark a square is, 0 to 4, by the time on the floor that day. */
export const shade = (minutes: number) => (minutes <= 0 ? 0 : 1 + [120, 360, 840].filter((step) => minutes > step).length);

/** Offices by the seven days they were made in, the latest first, and how many were used in each week since they were made. */
export function comingBack(teams: Team[], count: number, rows: number, weeks: number) {
  const today = count - 1;
  const usedIn = (team: Team, week: number) => sum(team.here.slice(Math.max(0, team.made + week * 7), team.made + week * 7 + 7)) > 0;
  const groups = Array.from({ length: rows }, (_, row) => {
    const to = today - row * 7;
    const made = teams.filter((team) => team.made > to - 7 && team.made <= to);
    // A week still to come has no number; one some of them are still in is "so far".
    return { from: to - 6, to, made: made.length, used: Array.from({ length: weeks }, (_, week) => (week > row ? null : made.filter((team) => usedIn(team, week)).length)) };
  });
  // Only offices whose second week is over say anything about coming back.
  const old = teams.filter((team) => team.made >= count - 91 && team.made <= today - 14);
  return { groups, old: old.length, back: old.filter((team) => usedIn(team, 1)).length };
}
