"use client";

import { useSyncExternalStore } from "react";
import { type MeetingInfo, type MeetingUsage } from "shared-protocol/messages";

/**
 * The office's meetings as the room tells them: the main one always, others
 * while anyone is in them, who is in each and who is talking. It arrives on
 * the floor socket we already hold, so the Meetings page, the rail and the
 * floor show a meeting live without receiving a byte of its media.
 */
interface MeetingsState {
  meetings: MeetingInfo[];
  /** The same meetings, replaced only when someone joins, leaves or starts one: its `speaking` is as of then. */
  roster: MeetingInfo[];
  /** When each person last started or stopped talking, for choosing whose video to show. */
  spokeAt: ReadonlyMap<string, number>;
  /** The place's meeting hours this period (docs/pricing.md), as the room last said. */
  usage: MeetingUsage | null;
}

const EMPTY: MeetingsState = { meetings: [], roster: [], spokeAt: new Map(), usage: null };
let state: MeetingsState = EMPTY;
const listeners = new Set<() => void>();

function set(next: MeetingsState) {
  state = next;
  listeners.forEach((listener) => listener());
}

/** The room's whole list, on arriving and whenever anyone joins, leaves or starts one. */
export function setMeetings(meetings: MeetingInfo[]) {
  const spokeAt = new Map(state.spokeAt);
  const now = Date.now();
  for (const meeting of meetings) {
    for (const member of meeting.members) if (member.speaking) spokeAt.set(member.id, now);
  }
  set({ ...state, meetings, roster: meetings, spokeAt });
}

/** The meeting hours, on arriving and whenever a meeting starts or stops counting. */
export function setMeetingUsage(usage: MeetingUsage) {
  set({ ...state, usage });
}

export function setSpeaking(id: string, on: boolean) {
  const meetings = state.meetings.map((meeting) =>
    meeting.members.some((member) => member.id === id)
      ? { ...meeting, members: meeting.members.map((member) => (member.id === id ? { ...member, speaking: on } : member)) }
      : meeting,
  );
  const spokeAt = new Map(state.spokeAt);
  spokeAt.set(id, Date.now());
  set({ ...state, meetings, spokeAt });
}

export function clearMeetings() {
  set(EMPTY);
}

export function meetingsState(): MeetingsState {
  return state;
}

export function subscribeMeetings(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useMeetings(): MeetingsState {
  return useSyncExternalStore(subscribeMeetings, () => state, () => EMPTY);
}

/** Who is in which meeting, waking only when that changes, not when someone talks. */
export function useMeetingRoster(): MeetingInfo[] {
  return useSyncExternalStore(subscribeMeetings, () => state.roster, () => EMPTY.roster);
}

/** The meeting hours, waking only when they change. */
export function useMeetingUsage(): MeetingUsage | null {
  return useSyncExternalStore(subscribeMeetings, () => state.usage, () => null);
}

export function meetingOf(id: string, meetings: MeetingInfo[] = state.meetings): MeetingInfo | undefined {
  return meetings.find((meeting) => meeting.members.some((member) => member.id === id));
}

export function peopleInMeetings(meetings: MeetingInfo[]): number {
  return meetings.reduce((sum, meeting) => sum + meeting.members.length, 0);
}

/**
 * How many are in meetings, for the rail. Only a change in the count wakes
 * whoever asks, not every word of who's talking.
 */
export function usePeopleInMeetings(): number {
  return useSyncExternalStore(subscribeMeetings, () => peopleInMeetings(state.meetings), () => 0);
}

/** Asks the floor to walk you into the meeting room (see GameScene). */
export const WALK_TO_MEETING_EVENT = "walkToMeetingRoom";

/** Whether your character stands in the meeting room, from the floor, as it changes. */
export const MEETING_ROOM_EVENT = "meetingRoomPresence";

let inRoom = false;
const roomListeners = new Set<() => void>();
if (typeof window !== "undefined") {
  window.addEventListener(MEETING_ROOM_EVENT, (event) => {
    inRoom = (event as CustomEvent<{ inside: boolean }>).detail.inside;
    roomListeners.forEach((listener) => listener());
  });
}

export function useInMeetingRoom(): boolean {
  return useSyncExternalStore(
    (listener) => {
      roomListeners.add(listener);
      return () => roomListeners.delete(listener);
    },
    () => inRoom,
    () => false,
  );
}


// A handle for looking into it while developing (and filling a meeting with stand-ins to see it full).
if (typeof window !== "undefined" && process.env.NODE_ENV === "development") {
  (window as unknown as Record<string, unknown>).__meetings = { state: meetingsState, set: setMeetings, speaking: setSpeaking };
}
