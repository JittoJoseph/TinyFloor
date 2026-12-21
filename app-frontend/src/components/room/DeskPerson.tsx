"use client";

import { useLocale, useTranslations } from "next-intl";
import { AudioLines, MessageSquare, Users } from "web-shared/components/ui/icons";
import { cn } from "web-shared/lib/utils";
import { Avatar } from "@/components/character/Avatar";
import { EMOJI, Gesture } from "@/components/ProximityActions";
import { usePlace } from "@/components/app/place";
import { SpotifyActivity, SpotifyMark } from "@/components/app/SpotifyActivity";
import { NoteText } from "@/components/app/StatusNote";
import { Menu } from "@/components/ui/Menu";
import { Tooltip } from "@/components/motion/tooltip";
import { callManager } from "@/lib/CallManager";
import { waveAt } from "@/lib/floor";
import { openFloorChat } from "@/lib/floorChat";
import { useRouter } from "@/lib/i18n/navigation";
import { NoteGlyph } from "@/lib/noteIcons";
import { AgentMark } from "@/lib/agentClients";
import { usePerson } from "@/lib/people";
import { did } from "@/lib/settle";
import { hoursAhead, timeIn } from "@/lib/timeZone";
import { useCall } from "@/lib/useCall";
import type { StatusNote } from "shared-protocol/messages";
import { surface } from "./ui";
import { AgentStateLine, useAgentNow } from "@/components/agents/AgentState";

const STATUSES = new Set(["available", "busy", "away", "in_call"]);

/**
 * Someone's desk, pressed (DeskCard): a small card of who sits there. Their
 * picture and name, and under it how they are now: their note, their status,
 * or that they're not in, with the time where they are when it isn't yours.
 * Then what you can do: in the office, a wave, a message and talking (a
 * meeting, when you're already talking to someone); on a call with others or
 * not in, only a message, which waits for them.
 */
export function DeskPerson({
  id,
  name,
  status,
  note,
  present,
  touch,
  onDone,
}: {
  id: string;
  name: string;
  status: string;
  note: StatusNote | null;
  /** They're in the office now. */
  present: boolean;
  touch: boolean;
  onDone: () => void;
}) {
  const t = useTranslations("proximity");
  const tShell = useTranslations("shell");
  const tStatus = useTranslations("status");
  const tMeetings = useTranslations("meetings");
  const tSpotify = useTranslations("spotify");
  const locale = useLocale();
  const router = useRouter();
  const place = usePlace();
  const { peers, outgoing } = useCall("peers", "outgoing");
  const profile = usePerson(id);
  const spotify = profile?.spotify ?? null;
  const zone = profile?.timeZone ?? null;
  const time = zone && hoursAhead(zone) !== 0 ? timeIn(zone, locale) : null;

  // An agent only chats: no wave, no call, and who added it where a person's time would be.
  const agent = place.people.find((one) => one.id === id)?.agent ?? null;
  const agentNow = useAgentNow(agent ? id : null);
  const asking = outgoing?.id === id;
  const meetingPath = place.paths.meetings;
  const asMeeting = peers.length > 0 && !!meetingPath;
  // On a call with others, or not in: only a message reaches them.
  const reachable = present && status !== "in_call" && !agent;
  const statusLabel = STATUSES.has(status) ? tStatus(`${status as "available"}.label`) : null;

  const how = agent && agentNow ? (
    <AgentStateLine now={agentNow} />
  ) : !present ? (
    <span className="truncate">{time ? `${tShell("notOnFloor")} · ${time}` : tShell("notOnFloor")}</span>
  ) : note ? (
    <>
      <NoteGlyph icon={note.icon} className="size-3.5 shrink-0" />
      <span className="truncate">{note.text}</span>
    </>
  ) : status !== "available" && statusLabel ? (
    <span className="truncate">{statusLabel}</span>
  ) : time ? (
    <span className="truncate">{tShell("localTime", { time })}</span>
  ) : (
    <span className="truncate">{statusLabel}</span>
  );

  const height = touch ? "h-11" : "h-9";
  const message = () => {
    did("hello");
    openFloorChat(id);
    onDone();
  };

  return (
    <div className={cn(surface, "squircle w-[17rem] rounded-[24px] p-3")}>
      <div className="flex min-w-0 items-center gap-3 px-0.5">
        <Avatar id={id} name={name} size={40} presence={present ? status : "offline"} />
        <div className="flex min-w-0 flex-1 flex-col leading-tight">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-[14.5px] font-semibold text-foreground">{name}</span>
            {agent && <AgentMark client={agent.client} label={tShell("agent")} />}
            {spotify && (
              <Menu
                side="top"
                align="start"
                width={264}
                trigger={
                  <button
                    type="button"
                    aria-label={tSpotify(spotify.kind === "jam" ? "inJam" : "listening")}
                    className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full outline-none hover:bg-foreground/[0.07] focus-visible:ring-2 focus-visible:ring-ring/60"
                  >
                    <SpotifyMark className="size-[13px] text-[#1ed760]" />
                  </button>
                }
              >
                <SpotifyActivity share={spotify} name={name} className="bg-transparent p-1.5" />
              </Menu>
            )}
          </span>
          {/* A long note is cut short here: pointed at, it's there in full. */}
          {note && present ? (
            <Tooltip content={<NoteText note={note} />} side="top" delay={250}>
              <span className="mt-1 flex min-w-0 items-center gap-1.5 text-[12.5px] text-muted-foreground">{how}</span>
            </Tooltip>
          ) : (
            <span className="mt-1 flex min-w-0 items-center gap-1.5 text-[12.5px] text-muted-foreground">{how}</span>
          )}
        </div>
      </div>

      <div className="mt-3 flex items-center gap-1.5">
        {reachable && (
          <Gesture className={cn(BUTTON, height, touch ? "w-11" : "w-9")} label={t("wave")} onSend={() => waveAt(id, "floor")} settle="wave">
            <span className={cn(EMOJI, "text-[16px]")}>👋</span>
          </Gesture>
        )}
        <button type="button" onClick={message} className={cn(BUTTON, height, "gap-1.5 px-3 text-[13px] font-medium", !reachable && "flex-1")}>
          <MessageSquare className="size-4" />
          {tShell("message")}
        </button>
        {reachable &&
          (asMeeting ? (
            <button
              type="button"
              title={tMeetings("makeMeetingHint")}
              onClick={() => {
                router.push(meetingPath!);
                callManager.startMeeting("", [id], "call");
                onDone();
              }}
              className={cn(GO, height)}
            >
              <Users className="size-4" strokeWidth={2.25} />
              <span className="truncate">{tMeetings("makeMeeting")}</span>
            </button>
          ) : (
            <button
              type="button"
              aria-disabled={asking}
              onClick={() => {
                if (asking) return;
                callManager.invite(id, name, "desk");
                onDone();
              }}
              className={cn(GO, height, asking && "cursor-default bg-ok/15 text-ok hover:bg-ok/15 active:scale-100 dark:text-ok")}
            >
              <AudioLines className="size-4" strokeWidth={2.25} />
              {asking ? t("asking") : t("talk")}
            </button>
          ))}
      </div>
    </div>
  );
}

const BUTTON =
  "squircle inline-flex shrink-0 cursor-pointer items-center justify-center rounded-[12px] bg-foreground/[0.06] text-foreground outline-none transition-[background-color,transform] duration-150 hover:bg-foreground/[0.1] focus-visible:ring-2 focus-visible:ring-ring/60 active:scale-[0.97]";
const GO =
  "squircle inline-flex min-w-0 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-[12px] bg-ok px-3 text-[13px] font-semibold text-white outline-none transition-[background-color,transform] duration-150 hover:bg-ok/90 focus-visible:ring-2 focus-visible:ring-ok/50 active:scale-[0.97] dark:text-[rgb(4_32_16)]";
