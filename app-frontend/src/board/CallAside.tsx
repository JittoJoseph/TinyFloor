"use client";

import { useEffect } from "react";
import { useTranslations } from "next-intl";
import { faceTint } from "web-shared/components/ui/Face";
import { Mic, MicOff, MonitorUp, MonitorX, PhoneOff, Video, Volume2, VolumeX } from "web-shared/components/ui/icons";
import { cn } from "web-shared/lib/utils";
import { CallStream } from "@/components/CallStream";
import { Avatar, AvatarOf, AvatarStack } from "@/components/character/Avatar";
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
  /** Talking, as the room says (a meeting's): the ring follows it as the stage's does. */
  talking?: boolean;
}

/** Others beside a meeting's board, at most: the ones talking or who spoke last; the rest are "n others". */
const MEETING_SHOWN = 3;

/*
 * One measure, so the corners run parallel: a card's corner, the keys' bar
 * and the phone's strip all come from it.
 */
const RADIUS = 20;
/** The call's keys, as the floor's dock draws them: compact rounded squares, in a panel with its corners. */
const KEY = "size-9 rounded-[10px]";
const DOCK_RADIUS = 16;
const squircle = "[corner-shape:squircle]";

/** Whether there's a call (or a meeting with others in it) for a board to show beside it. */
export function useInCall(): boolean {
  const { meeting, peers, meetingPeers } = useCall();
  return meeting ? meetingPeers.length > 0 : peers.length > 0;
}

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
  const { meeting, peers, meetingPeers, localStream, screenStream, micEnabled, cameraEnabled, speakerEnabled } = useCall();
  const mine = useMyMeeting();
  const place = usePlace();
  const nameOf = useMeetingName();
  const { spokeAt } = useMeetings();
  // A meeting's column has its people's video, as the stage does, while the board is open.
  useEffect(() => (meeting ? callManager.lookAtStage() : undefined), [meeting]);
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
        talking: !!members.get(peer.id)?.speaking,
      }))
    : peers.map((peer) => ({ key: peer.id, name: peer.name, voice: peer.stream, video: peer.stream, mic: peer.mic, camera: peer.camera }));
  // A meeting's people, whoever is talking first, then who spoke last, then who has a camera on, then as they came:
  // a few shown, the rest as "n others", so the column is the board's height however many are here.
  let hidden: Person[] = [];
  if (meeting) {
    const heard = (one: Person) => (one.talking ? Number.MAX_SAFE_INTEGER : (spokeAt.get(one.key) ?? 0));
    const arrived = (one: Person) => members.get(one.key)?.since ?? 0;
    others = [...others].sort((a, b) => heard(b) - heard(a) || Number(b.camera) - Number(a.camera) || arrived(a) - arrived(b));
    if (others.length > MEETING_SHOWN) {
      hidden = others.slice(MEETING_SHOWN - 1);
      others = others.slice(0, MEETING_SHOWN - 1);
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
    talking: !!(user && members.get(user.id)?.speaking),
  };
  // What you're in and for how long, at the head of the call's keys: the meeting's name and its clock, or the
  // call's. A call whose connection dropped and is being made again says so instead, as its card on the floor does.
  const reconnecting = !meeting && !!peers[0] && !peers[0].connected;
  const since = meeting ? (mine?.startedAt ?? null) : reconnecting ? null : (peers[0]?.since ?? null);
  const elapsed = useElapsed(since);
  if (!others.length) return null;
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
        <span className="flex shrink-0 -space-x-2 ps-0.5">
          {[...others.slice(0, 2), self].map((person) => (
            <Face key={person.key} person={person} size={30} />
          ))}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold leading-4">
            {meeting ? title : others[0].name}
            {!meeting && others.length + hidden.length > 1 && <span className="font-normal text-muted-foreground"> +{others.length + hidden.length - 1}</span>}
          </span>
          {time && <span className="block text-[12px] tabular-nums leading-4 text-muted-foreground">{time}</span>}
        </span>
        {mute}
        {camera}
        {hangUp}
      </div>

      {/* Anywhere wider: a column beside the board. */}
      <aside className="flex w-[clamp(14rem,22vw,19rem)] flex-col gap-2 max-sm:hidden">
        {/* Everyone shown shares the column's height, so its edges meet the board's. */}
        <ul className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden">
          {people.map((person) => (
            <PersonCard key={person.key} person={person} large={people.length + (hidden.length ? 1 : 0) <= 2} />
          ))}
          {hidden.length > 0 && (
            <li
              className={cn("flex min-h-0 flex-1 flex-col items-center justify-center gap-2 bg-muted text-muted-foreground shadow-[inset_0_0_0_1px_var(--ui-border)]", squircle)}
              style={{ borderRadius: RADIUS }}
            >
              <AvatarStack people={hidden.map((one) => ({ id: one.key, character: one.character }))} size={30} max={3} ring="var(--ui-muted)" />
              <span className="text-[12.5px] font-medium">{tMeetings("others", { count: hidden.length })}</span>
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
    </>
  );
}

/** A face on the phone's strip, ringed in ink while they talk. */
function Face({ person, size }: { person: Person; size: number }) {
  const speaking = useSpeaking(person.voice, person.mic) || !!person.talking;
  return <Who person={person} size={size} speaking={speaking} />;
}

/** Their avatar: the character the meeting knows for them, else the one on the floor. */
function Who({ person, size, speaking }: { person: Person; size: number; speaking: boolean }) {
  return person.character ? (
    <Avatar id={person.key} character={person.character} size={size} ring="var(--ui-card)" speaking={speaking} />
  ) : (
    <AvatarOf id={person.key} size={size} ring="var(--ui-card)" speaking={speaking} />
  );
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
        "relative w-full shrink-0 overflow-hidden bg-muted shadow-[inset_0_0_0_1px_var(--ui-border)]",
        squircle,
        "min-h-0 flex-1",
      )}
      style={{ borderRadius: RADIUS, background: video ? undefined : faceTint(person.key) }}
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
        <span aria-hidden className={cn("pointer-events-none absolute inset-0 shadow-[inset_0_0_0_2px_var(--ui-brand)]", squircle)} style={{ borderRadius: RADIUS }} />
      )}
      <span className={cn("absolute bottom-2.5 start-2.5 flex h-6 max-w-[calc(100%-1.25rem)] items-center gap-1 rounded-full px-2 text-[12px] font-medium", chip)}>
        {!person.mic && <MicOff className={cn("size-3.5 shrink-0", !video && "text-brand")} />}
        <span className="truncate">{person.name}</span>
      </span>
    </li>
  );
}
