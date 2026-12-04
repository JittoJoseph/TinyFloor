"use client";

import { AvatarStack } from "@/components/character/Avatar";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Video, X } from "web-shared/components/ui/icons";
import { MAIN_MEETING, type MeetingInfo } from "shared-protocol/messages";
import { useRouter } from "@/lib/i18n/navigation";
import { callManager } from "@/lib/CallManager";
import { useCall } from "@/lib/useCall";
import { useInMeetingRoom, useMeetings } from "@/lib/meetings";
import { usePlace } from "@/components/app/place";
import { floorCard } from "@/components/ui/bezel";
import { cn } from "web-shared/lib/utils";
import { clock, useElapsed, useMeetingName } from "./hooks";

/**
 * Walking into the meeting room yourself doesn't put you in a meeting: it
 * offers one, the way a door with voices behind it does: the busiest going,
 * or the main one to start. The same in an office and in the lobby.
 */
export function MeetingRoomPrompt() {
  const inRoom = useInMeetingRoom();
  const { meeting } = useCall();
  // Closed once, it stays closed until you walk out and back in.
  const [closedFor, setClosedFor] = useState(false);
  const [wasInRoom, setWasInRoom] = useState(inRoom);
  if (wasInRoom !== inRoom) {
    setWasInRoom(inRoom);
    if (!inRoom) setClosedFor(false);
  }
  const open = inRoom && !meeting && !closedFor;

  return (
    <div className="pointer-events-none absolute inset-x-0 top-16 z-40 flex justify-center px-3 sm:top-3">
      <AnimatePresence>
        {open && <RoomPrompt key="room" onClose={() => setClosedFor(true)} />}
      </AnimatePresence>
    </div>
  );
}

function useRise() {
  const reduce = useReducedMotion();
  return {
    // Out of the top edge, the way an island grows: a little narrow and high, then settling into its size.
    initial: reduce ? { opacity: 0 } : { opacity: 0, y: -14, scaleX: 0.86, scaleY: 0.7 },
    animate: { opacity: 1, y: 0, scaleX: 1, scaleY: 1 },
    exit: reduce ? { opacity: 0 } : { opacity: 0, y: -10, scaleX: 0.9, scaleY: 0.8, transition: { duration: 0.16, ease: [0.4, 0, 1, 1] as const } },
    transition: { type: "spring" as const, stiffness: 520, damping: 34, mass: 0.9 },
    style: { transformOrigin: "top center" },
  };
}

/**
 * The meeting worth offering: the busiest one going, the main one first
 * among equals; while none is, the main one, to start.
 */
function offered(meetings: MeetingInfo[]): MeetingInfo {
  const going = meetings
    .filter((one) => one.members.length > 0)
    .sort((a, b) => b.members.length - a.members.length || Number(b.id === MAIN_MEETING) - Number(a.id === MAIN_MEETING));
  return (
    going[0] ??
    meetings.find((one) => one.id === MAIN_MEETING) ?? { id: MAIN_MEETING, name: null, by: null, startedAt: null, members: [] }
  );
}

function RoomPrompt({ onClose }: { onClose: () => void }) {
  const t = useTranslations("meetings");
  const rise = useRise();
  const router = useRouter();
  const place = usePlace();
  const { meetings } = useMeetings();
  const nameOf = useMeetingName();
  const meeting = offered(meetings);
  const live = meeting.members.length > 0;
  const elapsed = useElapsed(live ? meeting.startedAt : null);
  // Standing at the door: connected ahead, so going in is quick. The microphone opens on joining.
  useEffect(() => callManager.getReady(false), []);

  const join = () => {
    if (place.paths.meetings) router.push(place.paths.meetings);
    callManager.joinMeeting(meeting.id, "floor");
  };

  return (
    <motion.div {...rise} role="dialog" aria-label={nameOf(meeting, place.name)} className={cn(floorCard, "pointer-events-auto flex h-[52px] max-w-full items-center gap-3 rounded-[22px] p-2 ps-2.5")}>
      {live ? (
        <AvatarStack people={meeting.members} size={32} max={3} />
      ) : (
        <span className="squircle flex size-9 shrink-0 items-center justify-center rounded-[14px] bg-foreground/[0.06] text-foreground/80">
          <Video className="size-[18px]" />
        </span>
      )}
      <span className="flex min-w-0 flex-col pe-1">
        <span className="truncate text-[13.5px] font-semibold leading-[18px] text-foreground">{nameOf(meeting, place.name)}</span>
        <span className="truncate text-[12px] tabular-nums leading-4 text-muted-foreground">
          {live ? `${t("people", { count: meeting.members.length })} · ${clock(elapsed)}` : t("emptyRoom")}
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={join}
          className={cn(
            "squircle inline-flex h-9 cursor-pointer items-center rounded-[14px] px-4 text-[13px] font-semibold outline-none transition-[background-color,transform] active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-ring/60",
            live ? "bg-ok text-[rgb(4_32_16)] hover:bg-ok/90" : "bg-foreground text-background hover:bg-foreground/85",
          )}
        >
          {live ? t("join") : t("start")}
        </button>
        <button
          type="button"
          onClick={onClose}
          aria-label={t("notNow")}
          title={t("notNow")}
          className="squircle flex size-9 cursor-pointer items-center justify-center rounded-[14px] text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.06] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
        >
          <X className="size-4" />
        </button>
      </span>
    </motion.div>
  );
}
