"use client";

import { memo, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { motion, useReducedMotion } from "motion/react";
import { ArrowUp, AudioLines, MessageSquare, Users } from "web-shared/components/ui/icons";
import { pokeAt, waveAt } from "@/lib/floor";
import { openFloorChat } from "@/lib/floorChat";
import { did } from "@/lib/settle";
import { useRouter } from "@/lib/i18n/navigation";
import { usePlace } from "@/components/app/place";
import { surface } from "./room/ui";
import { callManager } from "@/lib/CallManager";
import { useCall } from "@/lib/useCall";
import { cn } from "web-shared/lib/utils";
import type { StatusNote } from "shared-protocol/messages";
import { usePerson } from "@/lib/people";
import { NoteText } from "@/components/app/StatusNote";
import { NoteGlyph } from "@/lib/noteIcons";
import { AgentMark } from "@/lib/agentClients";
import { Tooltip } from "@/components/motion/tooltip";
import { Menu } from "@/components/ui/Menu";
import { SpotifyActivity, SpotifyMark } from "@/components/app/SpotifyActivity";
import { AgentStateLine, useAgentNow } from "@/components/agents/AgentState";
import { useFloor } from "@/lib/floor";
import { chat } from "@/lib/ChatSocket";
import { useAuth } from "@/contexts/AuthContext";

export interface NearbyPlayer {
  id: string;
  name: string;
  x: number;
  y: number;
  status: string;
  guest: boolean;
  /** Their status note, which says more than their status: shown in its place. */
  note?: StatusNote | null;
}

export const TOUCH_BREAKPOINT = 768;

const STATUSES = new Set(["available", "busy", "away", "in_call"]);

/**
 * What you can do with someone you've stopped beside, grown out of their name
 * tag in its place (ProximityOverlay), a squircle like the talk cards: their
 * name, and under it how they are when it's worth saying (their note, or
 * that they're busy, away or on a call); then a wave and a poke, shown as the very hand and finger they'll see
 * over the floor, a message, and talking, in the colour of talking. Talking
 * starts with voice, like stopping by a desk; the camera is in the dock once
 * you're talking. Already talking to someone, a third person is offered a
 * meeting instead. Someone on a call with others can only be messaged. Touch
 * gets the bigger sizes, since a fingertip needs more room than a cursor.
 */
export const ProximityActions = memo(function ProximityActions({
  player,
  touch = false,
}: {
  player: NearbyPlayer;
  touch?: boolean;
}) {
  const t = useTranslations("proximity");
  const tShell = useTranslations("shell");
  const tStatus = useTranslations("status");
  const tMeetings = useTranslations("meetings");
  const tSpotify = useTranslations("spotify");
  const router = useRouter();
  const place = usePlace();
  const { peers, outgoing } = useCall("peers", "outgoing");
  // Asked them already: the button says so until they answer, or it rings out.
  const asking = outgoing?.id === player.id;
  // Already talking to someone else: a third person makes it a meeting, in offices.
  const meetingPath = place.paths.meetings;
  const asMeeting = peers.length > 0 && !!meetingPath;
  // An agent only chats; someone on a call with others only gets messages too.
  const agent = place.people.find((one) => one.id === player.id)?.agent ?? null;
  const agentNow = useAgentNow(agent ? player.id : null);
  const busy = player.status === "in_call" || !!agent;
  // An agent come over to ask you something: its question, with its answers, over its card.
  const { user } = useAuth();
  const visit = useFloor().find((one) => one.id === player.id)?.agentVisit ?? null;
  const ask = agent && agentNow?.state === "waiting" && visit?.ask && user && visit.to === user.id ? visit.ask : null;
  const status = STATUSES.has(player.status) ? tStatus(`${player.status as "available"}.label`) : null;
  // What they're listening to, if they share it: a mark by their name, the rest a press away.
  const spotify = usePerson(player.guest ? null : player.id)?.spotify ?? null;
  const button = touch ? "size-10 rounded-[15px]" : "size-9 rounded-[14px]";
  const glyph = touch ? "text-[18px]" : "text-[15px]";
  const go = cn(PILL, "ms-1 bg-ok text-white hover:bg-ok/90 focus-visible:ring-ok/50 dark:text-[rgb(4_32_16)]", touch ? "h-10 rounded-[15px] px-4 text-[14px]" : "h-9 rounded-[14px] px-3.5 text-[13px]");

  return (
    <div
      className={cn(
        surface,
        "relative flex items-center rounded-[22px] [corner-shape:squircle]",
        touch ? "h-14 gap-0.5 pe-2 ps-4" : "h-12 gap-0.5 pe-1.5 ps-4",
      )}
    >
      {ask && <AskedYou key={ask.seq} ask={ask} touch={touch} />}
      {/* Their name; under it, only what's worth saying: their note, or that they're busy, away or on a call. Available goes without saying. */}
      {(() => {
        const how = agent && agentNow ? (
          // Its question is right above, in full: here only that it has one.
          <AgentStateLine now={ask ? { ...agentNow, asking: null } : agentNow} />
        ) : player.note ? (
          <>
            <NoteGlyph icon={player.note.icon} className="size-3 shrink-0" />
            <span className="truncate">{player.note.text}</span>
          </>
        ) : agent ? (
          <span className="truncate">{tShell("agentBy", { name: agent.owner })}</span>
        ) : player.status !== "available" && status ? (
          <span className="truncate">{status}</span>
        ) : null;
        const who = (
          <span className="flex min-w-0 flex-col justify-center pe-2 leading-tight">
            <span className="flex min-w-0 items-center gap-1.5">
              <span className={cn("max-w-[10rem] truncate font-semibold text-foreground", touch ? "text-[15px]" : "text-[13.5px]")}>{player.name}</span>
              {agent && <AgentMark client={agent.client} label={tShell("agent")} className="size-3" />}
              {spotify && (
                <Menu
                  side="top"
                  align="start"
                  width={264}
                  trigger={
                    <button type="button" aria-label={tSpotify(spotify.kind === "jam" ? "inJam" : "listening")} className={cn(BUTTON, "size-5 rounded-full")}>
                      <SpotifyMark className="size-[13px] text-[#1ed760]" />
                    </button>
                  }
                >
                  <SpotifyActivity share={spotify} name={player.name} className="bg-transparent p-1.5" />
                </Menu>
              )}
            </span>
            {how && <span className={cn("mt-0.5 flex min-w-0 max-w-[11rem] items-center gap-1.5 text-muted-foreground", touch ? "text-[12.5px]" : "text-[11.5px]")}>{how}</span>}
          </span>
        );
        // A long note is cut short here: pointed at, it's there in full.
        return player.note ? (
          <Tooltip content={<NoteText note={player.note} />} side="top" delay={250}>
            {who}
          </Tooltip>
        ) : (
          who
        );
      })()}

      <span aria-hidden="true" className="mx-1.5 h-6 w-px shrink-0 bg-border" />

      {!busy && (
        <>
          <Gesture className={button} label={t("wave")} onSend={() => waveAt(player.id, "floor")} settle="wave">
            <span className={cn(EMOJI, glyph)}>👋</span>
          </Gesture>
          <Gesture className={button} label={t("poke")} onSend={() => pokeAt(player.id, "floor")}>
            <span className={cn(EMOJI, glyph)}>👉</span>
          </Gesture>
        </>
      )}
      <Tooltip content={tShell("message")} side="top" delay={250}>
        <button
          type="button"
          aria-label={tShell("message")}
          onClick={() => {
            did("hello");
            openFloorChat(player.id);
          }}
          className={cn(BUTTON, button)}
        >
          <MessageSquare className={touch ? "size-[18px]" : "size-[16px]"} />
        </button>
      </Tooltip>

      {busy ? null : asMeeting ? (
        <button
          type="button"
          onClick={() => {
            router.push(meetingPath!);
            callManager.startMeeting("", [player.id], "call");
          }}
          title={tMeetings("makeMeetingHint")}
          className={go}
        >
          <Users className={touch ? "size-4" : "size-3.5"} strokeWidth={2.25} />
          {tMeetings("makeMeeting")}
        </button>
      ) : (
        <button
          type="button"
          aria-disabled={asking}
          onClick={() => {
            if (asking) return;
            callManager.invite(player.id, player.name, "floor");
          }}
          className={cn(go, asking && "cursor-default bg-ok/15 text-ok hover:bg-ok/15 active:scale-100 dark:text-ok")}
        >
          <AudioLines className={touch ? "size-4" : "size-3.5"} strokeWidth={2.25} />
          {asking ? t("asking") : t("talk")}
        </button>
      )}
    </div>
  );
},
// Where they stand on screen moves every frame the camera glides; this only changes with who they are and how they are.
(before, after) =>
  before.touch === after.touch &&
  before.player.id === after.player.id &&
  before.player.name === after.player.name &&
  before.player.status === after.player.status &&
  before.player.guest === after.player.guest &&
  before.player.note === after.player.note,
);

/**
 * What an agent that came over asked you, over its card: the question, the
 * answers it gave to press, and a field to write another. Either goes to it
 * as your reply in chat (the same as answering there), and it heads back to
 * its desk.
 */
function AskedYou({ ask, touch }: { ask: { channel: string; seq: number; text: string; options: string[] }; touch: boolean }) {
  const t = useTranslations("agentState");
  const tChat = useTranslations("chat");
  const [sent, setSent] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const reduce = useReducedMotion();
  const answer = (text: string) => {
    setSent(text);
    did("hello");
    chat.say(ask.channel, text, [], [], ask.seq);
  };
  return (
    <motion.div
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1, transition: { type: "spring", stiffness: 480, damping: 34, mass: 0.7 } }}
      className={cn(
        surface,
        "absolute bottom-full left-1/2 mb-2 w-max -translate-x-1/2 rounded-[20px] p-3 [corner-shape:squircle]",
        touch ? "max-w-[min(20rem,calc(100vw-2rem))]" : "max-w-[18rem]",
      )}
    >
      <p className={cn("line-clamp-4 text-foreground", touch ? "text-[14px] leading-[1.4]" : "text-[13px] leading-[1.4]")}>{ask.text}</p>
      {!!ask.options.length && (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {ask.options.map((option, index) => (
            <button
              key={option}
              type="button"
              disabled={sent !== null}
              onClick={() => answer(option)}
              className={cn(
                PILL,
                "font-medium",
                touch ? "h-9 rounded-[13px] px-3 text-[13.5px]" : "h-8 rounded-[12px] px-2.5 text-[12.5px]",
                sent === option
                  ? "bg-foreground text-background"
                  : sent !== null
                    ? "bg-muted text-foreground opacity-40"
                    : index === 0
                      ? "bg-foreground text-background hover:bg-foreground/90"
                      : "bg-muted text-foreground hover:bg-foreground/[0.12]",
              )}
            >
              {option}
            </button>
          ))}
        </div>
      )}
      {sent === null ? (
        <form
          className={cn(
            "mt-2 flex items-center rounded-[12px] border border-border ps-2.5 pe-1 [corner-shape:squircle] focus-within:border-foreground/40",
            touch ? "h-9" : "h-8",
          )}
          onSubmit={(event) => {
            event.preventDefault();
            if (draft.trim()) answer(draft.trim());
          }}
        >
          <input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => event.stopPropagation()}
            maxLength={200}
            placeholder={t(ask.options.length ? "orType" : "typeAnswer")}
            aria-label={t(ask.options.length ? "orType" : "typeAnswer")}
            className={cn("h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground", touch ? "text-[14px]" : "text-[12.5px]")}
          />
          <button
            type="submit"
            aria-label={tChat("send")}
            className={cn(
              "grid size-6 shrink-0 place-items-center rounded-[8px] bg-foreground text-background transition-opacity duration-150 [corner-shape:squircle]",
              draft.trim() ? "opacity-100" : "pointer-events-none opacity-0",
            )}
          >
            <ArrowUp className="size-3.5" strokeWidth={2.25} />
          </button>
        </form>
      ) : (
        !ask.options.includes(sent) && <p className="mt-2 line-clamp-2 text-[12.5px] text-muted-foreground">{sent}</p>
      )}
    </motion.div>
  );
}

export const EMOJI = "font-[Apple_Color_Emoji,Segoe_UI_Emoji,Noto_Color_Emoji,sans-serif] leading-none";
const BUTTON =
  "inline-flex shrink-0 cursor-pointer items-center justify-center text-foreground outline-none transition-colors duration-150 hover:bg-foreground/[0.07] focus-visible:ring-2 focus-visible:ring-ring/60 [corner-shape:squircle]";
const PILL =
  "inline-flex shrink-0 cursor-pointer items-center gap-1.5 font-semibold outline-none transition-[background-color,transform] duration-150 focus-visible:ring-2 active:scale-[0.97] [corner-shape:squircle]";

/** How long a wave or a poke takes to be ready again: a poke is a nudge, not a drum roll. */
const GESTURE_REST_MS = 1500;

/**
 * A wave or a poke, as the hand or finger it puts on the floor (over you, or
 * jabbing at them). Pressed, it springs out as it goes, then rests a moment
 * before it can go again.
 */
export function Gesture({ className, label, children, onSend, settle }: { className: string; label: string; children: ReactNode; onSend: () => void; settle?: string }) {
  const reduce = useReducedMotion();
  const [sent, setSent] = useState(0);
  const [resting, setResting] = useState(false);
  return (
    <Tooltip content={label} side="top" delay={250}>
      <button
        type="button"
        aria-label={label}
        aria-disabled={resting}
        data-settle={settle}
        className={cn(BUTTON, className, resting && "cursor-default hover:bg-transparent")}
        onClick={() => {
          if (resting) return;
          onSend();
          setSent((n) => n + 1);
          setResting(true);
          window.setTimeout(() => setResting(false), GESTURE_REST_MS);
        }}
      >
        <motion.span
          key={sent}
          className="flex"
          initial={sent && !reduce ? { scale: 1.6, rotate: -14, y: -6 } : false}
          animate={{ scale: 1, rotate: 0, y: 0, opacity: resting ? 0.4 : 1 }}
          transition={{ type: "spring", stiffness: 480, damping: 15 }}
        >
          {children}
        </motion.span>
      </button>
    </Tooltip>
  );
}
