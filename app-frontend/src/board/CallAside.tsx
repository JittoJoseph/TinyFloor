"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { MeetingTile, TILE_SURFACE } from "@/components/meetings/MeetingTile";
import { MeetingChat } from "@/components/meetings/MeetingChat";
import { useMeetingChat } from "@/lib/meetingChat";
import { MessageSquare, Mic, MicOff, MonitorUp, MonitorX, PhoneOff, Video, Volume2, VolumeX } from "web-shared/components/ui/icons";
import { cn } from "web-shared/lib/utils";
import { CallStream } from "@/components/CallStream";
import { Avatar, AvatarStack } from "@/components/character/Avatar";
import { usePlace } from "@/components/app/place";
import { clock, useElapsed, useMeetingName, useMyMeeting } from "@/components/meetings/hooks";
import { MicMutedHint } from "@/components/meetings/MicMutedHint";
import { IconButton } from "@/components/ui/IconButton";
import { useMeetings } from "@/lib/meetings";
import { useAuth } from "@/contexts/AuthContext";
import { callManager } from "@/lib/CallManager";
import { usePrefs } from "@/lib/prefs";
import { useCall } from "@/lib/useCall";
import { useSpeaking } from "@/lib/useSpeaking";

interface Person {
  key: string;
  name: string;
  /** Their voice, for the ring while they speak (it plays elsewhere: CallCards, MeetingAudio). */
  voice: MediaStream | null;
  video: MediaStream | null;
  mic: boolean;
  camera: boolean;
  self?: boolean;
  /** Their character, as the meeting knows it (someone not on this floor has none to look up). */
  character?: string;
  /** Their photo or colour, as the meeting knows it. */
  face?: string;
  /** Their own name, for their initials (yours is shown as "You"). */
  fullName?: string;
  /** Talking, as the room says (a meeting's): the ring follows it as the stage's does. */
  talking?: boolean;
}

/** Others beside a meeting's board, at most: the ones talking or who spoke last; the rest are "n others". */
const MEETING_SHOWN = 3;

/*
 * One measure, so the corners run parallel: a card's corner, the keys' bar
 * and the phone's strip all come from it.
 */
const RADIUS = 22;
/** The call's keys, as the floor's dock draws them: compact rounded squares, in a panel with its corners. */
const KEY = "size-9 rounded-[10px]";
const DOCK_RADIUS = 16;
const squircle = "[corner-shape:squircle]";

/**
 * The call beside whichever board is open, the office's or the call's own:
 * the board on the left, the people on the right, them above and you below,
 * each their camera or their colour with their face, ringed in ink while they
 * talk, and the keys a call needs under them (the dock is under the board).
 * On a phone, one strip under the board: the faces, who and how long, mute
 * and leave.
 */
export function CallAside() {
  const t = useTranslations("controls");
  const tc = useTranslations("common");
  const tCall = useTranslations("call");
  const { user } = useAuth();
  const tMeetings = useTranslations("meetings");
  const { meeting, peers, meetingPeers, stage, localStream, screenStream, micEnabled, cameraEnabled, speakerEnabled } = useCall();
  const mine = useMyMeeting();
  const place = usePlace();
  const nameOf = useMeetingName();
  const { spokeAt } = useMeetings();
  // The meeting's chat, open in the column in place of all but one card.
  const [chatOpen, setChatOpen] = useState(false);
  const { unread } = useMeetingChat();
  // A meeting's column has its people's video while the board is open: exactly the cards it shows (the stage's
  // `board`), or with the chat open only the one (`boardChat`).
  useEffect(() => (meeting ? callManager.lookAt(chatOpen ? "boardChat" : "board") : undefined), [meeting, chatOpen]);
  const members = new Map((mine?.members ?? []).map((one) => [one.id, one]));
  let others: Person[] = meeting
    ? meetingPeers.map((peer) => ({
        key: peer.id,
        name: peer.name,
        voice: peer.audio,
        video: peer.camera,
        mic: peer.mic,
        camera: peer.cameraOn && !!peer.camera,
        character: members.get(peer.id)?.character,
        face: members.get(peer.id)?.face,
        talking: !!members.get(peer.id)?.speaking,
      }))
    : peers.map((peer) => ({ key: peer.id, name: peer.name, voice: peer.stream, video: peer.stream, mic: peer.mic, camera: peer.camera }));
  // A meeting's people: the ones the stage chose for the column (whoever is talking, then who spoke last), their
  // video the only video received; the rest as "n others", so the column is the board's height however many are here.
  let hidden: Person[] = [];
  if (meeting) {
    const chosen = stage.focus?.kind === "camera" && !stage.grid ? [stage.focus.id, ...stage.side] : null;
    if (chosen) {
      const byId = new Map(others.map((one) => [one.key, one]));
      const shown = chosen.flatMap((id) => byId.get(id) ?? []);
      hidden = others.filter((one) => !chosen.includes(one.key));
      others = shown;
    } else {
      // Until the stage has caught up with the board (a moment), the same order worked out here.
      const heard = (one: Person) => (one.talking ? Number.MAX_SAFE_INTEGER : (spokeAt.get(one.key) ?? 0));
      const arrived = (one: Person) => members.get(one.key)?.since ?? 0;
      others = [...others].sort((a, b) => heard(b) - heard(a) || Number(b.camera) - Number(a.camera) || arrived(a) - arrived(b));
      if (others.length > MEETING_SHOWN) {
        hidden = others.slice(MEETING_SHOWN - 1);
        others = others.slice(0, MEETING_SHOWN - 1);
      }
    }
  }
  const self: Person = {
    key: user?.id ?? "self",
    name: tc("you"),
    voice: localStream,
    video: localStream,
    mic: micEnabled,
    camera: cameraEnabled,
    self: true,
    character: user?.character ?? undefined,
    face: user?.face,
    fullName: user?.displayName,
    talking: !!(user && members.get(user.id)?.speaking),
  };
  // What you're in and for how long, at the head of the call's keys: the meeting's name and its clock, or the
  // call's. A call whose connection dropped and is being made again says so instead, as its card on the floor does.
  const reconnecting = !meeting && !!peers[0] && !peers[0].connected;
  const since = meeting ? (mine?.startedAt ?? null) : reconnecting ? null : (peers[0]?.since ?? null);
  const elapsed = useElapsed(since);
  if (!meeting && !others.length) return null;
  const title = meeting && mine ? nameOf(mine, place.name) : tCall("onCall");
  const time = reconnecting ? tCall("connecting") : since === null ? null : clock(elapsed);
  const people = [...others, self];
  const canShareScreen = typeof navigator !== "undefined" && !!navigator.mediaDevices?.getDisplayMedia;

  // The floor dock's own keys, drawn the same (KEY, tones), so the call feels the same over a board as over the floor.
  const leave = () => (meeting ? callManager.leaveMeeting() : callManager.hangUp());
  const mute = (
    <IconButton
      label={micEnabled ? t("muteMic") : t("unmuteMic")}
      tone={micEnabled ? "soft" : "off"}
      className={KEY}
      aria-pressed={!micEnabled}
      onClick={() => callManager.setMic(!micEnabled)}
      icon={micEnabled ? <Mic /> : <MicOff />}
    />
  );
  const camera = (
    <IconButton
      label={cameraEnabled ? t("cameraOff") : t("cameraOn")}
      tone={cameraEnabled ? "solid" : "ghost"}
      className={KEY}
      aria-pressed={cameraEnabled}
      onClick={() => void callManager.setCamera(!cameraEnabled)}
      icon={<Video />}
    />
  );
  const hangUp = (
    <IconButton label={meeting ? t("leaveMeeting") : t("leaveCall")} tone="danger" className="h-9 w-12 rounded-[10px]" onClick={leave} icon={<PhoneOff />} />
  );

  return (
    <>
      {/* A phone: one strip under the board, as the floor's dock: who, how long, and the keys that matter. */}
      <div
        className={cn("on-floor flex w-full items-center gap-2 border border-border bg-card/95 p-1.5 text-foreground shadow-float backdrop-blur-md sm:hidden", squircle)}
        style={{ borderRadius: DOCK_RADIUS }}
      >
        {/* Who's in it: a few faces, ringed while they talk, and how many in all once that's more than the two of you. */}
        <span className="isolate flex shrink-0 items-center gap-2.5 ps-0.5">
          <span className="flex items-center">
            {[...others.slice(0, 2), self].map((person, index) => (
              <span key={person.key} className="relative" style={{ zIndex: 3 - index, marginInlineStart: index ? -8 : undefined }}>
                <Face person={person} size={30} />
              </span>
            ))}
          </span>
          {others.length + hidden.length > 1 && <span className="text-[14px] font-semibold tabular-nums">{others.length + hidden.length + 1}</span>}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold leading-4">{meeting ? title : others[0]?.name}</span>
          {time && <span className="block text-[12px] tabular-nums leading-4 text-muted-foreground">{time}</span>}
        </span>
        {mute}
        {camera}
        {hangUp}
      </div>

      {/* Anywhere wider, in a meeting: its cards as the stage draws them, its chat, and the call's keys. */}
      {meeting && mine ? (
        <MeetingColumn
          meeting={mine}
          title={title}
          time={time}
          selfId={user?.id}
          others={others}
          hidden={hidden}
          self={self}
          chatOpen={chatOpen}
          setChatOpen={setChatOpen}
          keys={
            <>
              {mute}
              {camera}
              {canShareScreen && (
                <IconButton
                  label={screenStream ? t("stopSharing") : t("shareScreen")}
                  tone={screenStream ? "solid" : "ghost"}
                  className={KEY}
                  aria-pressed={!!screenStream}
                  onClick={() => callManager.setScreen(!screenStream)}
                  icon={screenStream ? <MonitorX /> : <MonitorUp />}
                />
              )}
              <IconButton
                label={unread && !chatOpen ? tMeetings("chatUnread", { count: unread }) : tMeetings("chat")}
                tone={chatOpen ? "solid" : "ghost"}
                className={cn(KEY, "relative")}
                aria-pressed={chatOpen}
                onClick={() => setChatOpen(!chatOpen)}
                icon={<MessageSquare />}
                mark={
                  unread && !chatOpen ? (
                    <span className="absolute -end-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-foreground px-1 text-[10.5px] font-semibold tabular-nums text-background ring-2 ring-card">
                      {unread > 9 ? "9+" : unread}
                    </span>
                  ) : undefined
                }
              />
              {/* Your speakers off: said, with the way back; on, no key for it (as on the stage). */}
              {!speakerEnabled && (
                <IconButton label={t("unmuteSpeaker")} tone="off" className={KEY} aria-pressed onClick={() => callManager.setSpeaker(true)} icon={<VolumeX />} />
              )}
              <span className="flex-1" />
              {hangUp}
            </>
          }
        />
      ) : (
      <aside className="flex w-[clamp(14rem,22vw,19rem)] flex-col gap-2 max-sm:hidden">
        {/* The cards from the top, each the shape of a camera's picture: one or two never stretched to the
            column's height, more sharing it (each no taller than that shape) so the column ends with the board. */}
        <ul className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden">
          {people.map((person) => (
            <PersonCard key={person.key} person={person} large={people.length <= 2} />
          ))}
          {meeting && !others.length && (
            // Alone in the meeting: what the stage says, under your own card.
            <li className="px-1 pt-1 text-[12.5px] text-muted-foreground">{tMeetings("aloneShort")}</li>
          )}
          {hidden.length > 0 && (
            <li
              className={cn("flex h-12 shrink-0 items-center gap-2.5 bg-muted px-2.5 text-muted-foreground shadow-[inset_0_0_0_1px_var(--ui-border)]", squircle)}
              style={{ borderRadius: RADIUS - 6 }}
            >
              <AvatarStack people={hidden.map((one) => ({ id: one.key, name: one.fullName ?? one.name, face: one.face }))} size={28} max={3} ring="var(--ui-muted)" />
              <span className="truncate text-[12.5px] font-medium">{tMeetings("others", { count: hidden.length })}</span>
            </li>
          )}
        </ul>
        {/* The call's keys, as the floor's dock has them, under what you're in and for how long. */}
        <div className="relative shrink-0">
          <div className="absolute inset-x-0 bottom-full mb-2 flex justify-center">
            <MicMutedHint />
          </div>
          <div
            className={cn("on-floor border border-border bg-card/95 p-1.5 text-foreground shadow-float backdrop-blur-md [--face-ring:var(--ui-card)]", squircle)}
            style={{ borderRadius: DOCK_RADIUS }}
          >
            <p className="flex h-7 items-center gap-2 px-1.5 text-[12.5px]">
              <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", reconnecting ? "bg-warn" : "bg-ok")} />
              <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
              {time && <span className="shrink-0 tabular-nums text-muted-foreground">{time}</span>}
            </p>
            <div className="mt-1 flex items-center gap-1">
              {mute}
              {camera}
              {canShareScreen && (
                <IconButton
                  label={screenStream ? t("stopSharing") : t("shareScreen")}
                  tone={screenStream ? "solid" : "ghost"}
                  className={KEY}
                  aria-pressed={!!screenStream}
                  onClick={() => callManager.setScreen(!screenStream)}
                  icon={screenStream ? <MonitorX /> : <MonitorUp />}
                />
              )}
              <IconButton
                label={speakerEnabled ? t("muteSpeaker") : t("unmuteSpeaker")}
                tone={speakerEnabled ? "ghost" : "off"}
                className={KEY}
                aria-pressed={!speakerEnabled}
                onClick={() => callManager.setSpeaker(!speakerEnabled)}
                icon={speakerEnabled ? <Volume2 /> : <VolumeX />}
              />
              <span className="flex-1" />
              <span aria-hidden className="h-6 w-px shrink-0 bg-border" />
              {hangUp}
            </div>
          </div>
        </div>
      </aside>
      )}
    </>
  );
}

/**
 * A meeting beside its board: the cards the stage would show here, drawn as
 * its tiles are (the person talking, one more, you, then how many others),
 * or with the chat open only the person talking above the chat, so the
 * column asks for one video rather than three. The call's keys at its foot.
 */
function MeetingColumn({
  meeting,
  title,
  time,
  selfId,
  others,
  hidden,
  self,
  chatOpen,
  setChatOpen,
  keys,
}: {
  meeting: NonNullable<ReturnType<typeof useMyMeeting>>;
  title: string;
  time: string | null;
  selfId?: string;
  others: Person[];
  hidden: Person[];
  self: Person;
  chatOpen: boolean;
  setChatOpen: (open: boolean) => void;
  keys: ReactNode;
}) {
  const tMeetings = useTranslations("meetings");
  const tRoom = useTranslations("room");
  const { mirrorVideo } = usePrefs();
  const { meetingPeers } = useCall();
  const connecting = new Set(meetingPeers.filter((peer) => peer.mic && !peer.audio).map((peer) => peer.id));
  const alone = !others.length;
  // With the chat open: only the one talking (or, alone, nobody: the chat says who's here).
  const cards = chatOpen ? others.slice(0, 1) : [...others, self];
  const tile = (person: Person) => (
    <MeetingTile
      id={person.key}
      name={person.fullName ?? person.name}
      label={person.self ? tMeetings("you") : undefined}
      face={person.face}
      video={person.camera ? person.video : null}
      speaking={!!person.talking}
      micOff={!person.mic}
      mirror={!!person.self && mirrorVideo}
      connecting={!person.self && connecting.has(person.key) ? tRoom("connecting") : undefined}
      caption={person.self && alone && !chatOpen ? tMeetings("aloneShort") : undefined}
      compact
      className="size-full"
    />
  );
  return (
    <aside className="flex w-[clamp(16rem,24vw,21rem)] flex-col gap-2 max-sm:hidden">
      {/* Each card the shape of a camera's picture; more than fit share the height, none taller than that. */}
      <ul className={cn("flex min-h-0 flex-col gap-2 overflow-hidden", !chatOpen && "flex-1")}>
        {cards.map((person) => (
          <li key={person.key} className="aspect-video min-h-0 w-full shrink">
            {tile(person)}
          </li>
        ))}
        {!chatOpen && hidden.length > 0 && (
          <li
            className={cn("flex h-11 shrink-0 items-center gap-2.5 rounded-[16px] px-2.5 text-foreground/80 ring-1 ring-inset ring-foreground/[0.05]", squircle)}
            style={{ background: TILE_SURFACE }}
          >
            <AvatarStack people={hidden.map((one) => ({ id: one.key, name: one.fullName ?? one.name, face: one.face }))} size={24} max={3} ring={TILE_SURFACE} />
            <span className="truncate text-[12.5px] font-medium">{tMeetings("others", { count: hidden.length })}</span>
          </li>
        )}
      </ul>
      {chatOpen && (
        <MeetingChat meeting={meeting} selfId={selfId} onSay={(text) => callManager.say(text)} onClose={() => setChatOpen(false)} className="min-h-0 flex-1" />
      )}
      {/* The call's keys, as the floor's dock has them, under what you're in and for how long. */}
      <div className="relative shrink-0">
        <div className="absolute inset-x-0 bottom-full mb-2 flex justify-center">
          <MicMutedHint />
        </div>
        <div
          className={cn("on-floor border border-border bg-card/95 p-1.5 text-foreground shadow-float backdrop-blur-md [--face-ring:var(--ui-card)]", squircle)}
          style={{ borderRadius: DOCK_RADIUS }}
        >
          <p className="flex h-7 items-center gap-2 px-1.5 text-[12.5px]">
            <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-ok" />
            <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
            {time && <span className="shrink-0 tabular-nums text-muted-foreground">{time}</span>}
          </p>
          <div className="mt-1 flex items-center gap-1">{keys}</div>
        </div>
      </div>
    </aside>
  );
}

/** A face on the phone's strip, ringed in ink while they talk. */
function Face({ person, size }: { person: Person; size: number }) {
  const speaking = useSpeaking(person.voice, person.mic) || !!person.talking;
  return <Who person={person} size={size} speaking={speaking} ring="var(--ui-card)" />;
}

/** Their picture: the photo or colour the meeting knows for them, else what's known of them here. */
function Who({ person, size, speaking, ring }: { person: Person; size: number; speaking: boolean; ring?: string }) {
  return <Avatar id={person.key} name={person.fullName ?? person.name} face={person.face} size={size} speaking={speaking} ring={ring} />;
}

/** One person beside the board: their camera, or their colour with their face, and their name. */
function PersonCard({ person, large }: { person: Person; large: boolean }) {
  const { mirrorVideo } = usePrefs();
  const speaking = useSpeaking(person.voice, person.mic) || !!person.talking;
  const video = person.camera && !!person.video?.getVideoTracks().length;
  // On a camera, the meeting tiles' own badge; on their colour, the card's.
  const chip = video ? "bg-black/45 text-white backdrop-blur-sm" : "bg-card text-foreground shadow-sm";
  return (
    <li
      className={cn(
        "relative aspect-[4/3] min-h-0 w-full shrink overflow-hidden bg-muted shadow-[inset_0_0_0_1px_var(--ui-border)]",
        squircle,
      )}
      style={{ borderRadius: RADIUS, background: video ? undefined : TILE_SURFACE }}
    >
      {video ? (
        // Only the picture: their voice already plays where the call keeps it.
        <CallStream stream={person.video!} muted seed={person.key} mirror={!!person.self && mirrorVideo} fit="cover" />
      ) : (
        <span className="absolute inset-0 flex items-center justify-center pb-3">
          <Who person={person} size={large ? 80 : 52} speaking={speaking} />
        </span>
      )}
      {/* Talking with a camera on: the card itself is ringed, as a meeting's tile is. */}
      {video && speaking && (
        <span aria-hidden className={cn("pointer-events-none absolute inset-0 shadow-[inset_0_0_0_2px_var(--ui-foreground)]", squircle)} style={{ borderRadius: RADIUS }} />
      )}
      <span className={cn("squircle absolute bottom-2.5 start-2.5 flex h-6 max-w-[calc(100%-1.25rem)] items-center gap-1 rounded-[9px] px-2 text-[12px] font-medium", chip)}>
        {!person.mic && <MicOff className="size-3.5 shrink-0" />}
        <span className="truncate">{person.name}</span>
      </span>
    </li>
  );
}
