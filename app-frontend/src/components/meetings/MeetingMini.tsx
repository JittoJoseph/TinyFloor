"use client";

import { usePlace } from "@/components/app/place";
import { CallWindow } from "@/components/calls/CallWindow";
import { useMyMeeting } from "./hooks";
import { useFloorChat } from "@/lib/floorChat";
import { cn } from "web-shared/lib/utils";

/**
 * Your meeting, while you look at the floor: the same small dark card as the
 * window that stays on top of other apps (CallWindow), in the corner, pressed
 * to go back to the meeting. Out here only that one small video is received.
 */
export function MeetingMini() {
  const place = usePlace();
  const meeting = useMyMeeting();
  // A conversation open in the corner: the meeting's card moves along beside it.
  const chatOpen = !!useFloorChat();
  if (!meeting || !place.paths.meetings) return null;
  return (
    <div className={cn("pointer-events-auto absolute end-3 top-16 z-40 sm:bottom-4 sm:top-auto", chatOpen ? "sm:end-[25.25rem]" : "sm:end-4")}>
      <CallWindow variant="floor" />
    </div>
  );
}
