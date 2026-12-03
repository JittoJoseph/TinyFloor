"use client";

import { useTranslations } from "next-intl";
import { faceTint } from "web-shared/components/ui/Face";
import { Mic, MicOff, PhoneOff, Video, VideoOff } from "web-shared/components/ui/icons";
import { cn } from "web-shared/lib/utils";
import { CallStream } from "@/components/CallStream";
import { AvatarOf } from "@/components/character/Avatar";
import { clock, useElapsed } from "@/components/meetings/hooks";
import { RoomIconButton, surface } from "@/components/room/ui";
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
}

/*
 * One measure, so the corners run parallel: a card's corner, the keys' bar
 * and the phone's strip all come from it.
 */
const RADIUS = 20;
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
  const { meeting, peers, meetingPeers, localStream, micEnabled, cameraEnabled } = useCall();
  const others: Person[] = meeting
    ? meetingPeers.map((peer) => ({ key: peer.id, name: peer.name, voice: peer.audio, video: peer.camera, mic: peer.mic, camera: peer.cameraOn && !!peer.camera }))
    : peers.map((peer) => ({ key: peer.id, name: peer.name, voice: peer.stream, video: peer.stream, mic: peer.mic, camera: peer.camera }));
  const self: Person = { key: user?.id ?? "self", name: tc("you"), voice: localStream, video: localStream, mic: micEnabled, camera: cameraEnabled, self: true };
  // How long a call has gone on, on the other person's card; a meeting has its own clock elsewhere. A call whose
  // connection dropped and is being made again says so instead, as the call's card on the floor does.
  const reconnecting = !meeting && !!peers[0] && !peers[0].connected;
  const since = meeting || reconnecting ? null : (peers[0]?.since ?? null);
  const elapsed = useElapsed(since);
  if (!others.length) return null;
  const time = reconnecting ? tCall("connecting") : since === null ? undefined : clock(elapsed);
  const people = [...others, self];
  const few = people.length <= 2;

  const leave = () => (meeting ? callManager.leaveMeeting() : callManager.hangUp());
  const mute = (
    <RoomIconButton
      size="sm"
      className="size-9 border-transparent"
      tone={micEnabled ? "quiet" : "alert"}
      title={micEnabled ? t("muteMic") : t("unmuteMic")}
      aria-pressed={!micEnabled}
      onClick={() => callManager.setMic(!micEnabled)}
      icon={micEnabled ? <Mic className="size-[18px]" /> : <MicOff className="size-[18px]" />}
    />
  );
  const hangUp = (
    <RoomIconButton
      size="sm"
      className="h-9 w-12 border-transparent"
      tone="danger"
      title={meeting ? t("leaveMeeting") : t("leaveCall")}
      onClick={leave}
      icon={<PhoneOff className="size-[18px]" />}
    />
  );

  return (
    <>
      {/* A phone: one strip under the board. */}
      <div className={cn(surface, squircle, "flex w-full items-center gap-2 p-1.5 text-foreground sm:hidden")} style={{ borderRadius: RADIUS }}>
        <span className="flex shrink-0 -space-x-2 ps-0.5">
          {[...others.slice(0, 2), self].map((person) => (
            <Face key={person.key} person={person} size={32} />
          ))}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold leading-4">
            {others[0].name}
            {others.length > 1 && <span className="font-normal text-muted-foreground"> +{others.length - 1}</span>}
          </span>
          {time && <span className="block text-[12px] tabular-nums leading-4 text-muted-foreground">{time}</span>}
        </span>
        {mute}
        {hangUp}
      </div>

      {/* Anywhere wider: a column beside the board. */}
      <aside className="flex w-[clamp(14rem,22vw,19rem)] flex-col gap-2 max-sm:hidden">
        <ul className={cn("flex min-h-0 flex-1 flex-col gap-2", few ? "overflow-hidden" : "overflow-y-auto")}>
          {people.map((person, i) => (
            <PersonCard key={person.key} person={person} large={few} time={i === 0 ? time : undefined} />
          ))}
        </ul>
        <div className={cn(surface, squircle, "flex shrink-0 items-center gap-1 p-1.5")} style={{ borderRadius: RADIUS }}>
          {mute}
          <RoomIconButton
            size="sm"
            className="size-9 border-transparent"
            tone={cameraEnabled ? "dark" : "quiet"}
            title={cameraEnabled ? t("cameraOff") : t("cameraOn")}
            aria-pressed={cameraEnabled}
            onClick={() => void callManager.setCamera(!cameraEnabled)}
            icon={cameraEnabled ? <Video className="size-[18px]" /> : <VideoOff className="size-[18px]" />}
          />
          <span className="flex-1" />
          {hangUp}
        </div>
      </aside>
    </>
  );
}

/** A face on the phone's strip, ringed in ink while they talk. */
function Face({ person, size }: { person: Person; size: number }) {
  const speaking = useSpeaking(person.voice, person.mic);
  return <AvatarOf id={person.key} size={size} ring="var(--ui-card)" speaking={speaking} />;
}

/** One person beside the board: their camera, or their colour with their face; their name, and on the other person's, the time. */
function PersonCard({ person, large, time }: { person: Person; large: boolean; time?: string }) {
  const { mirrorVideo } = usePrefs();
  const speaking = useSpeaking(person.voice, person.mic);
  const video = person.camera && !!person.video?.getVideoTracks().length;
  // On a camera, the meeting tiles' own badge; on their colour, the card's.
  const chip = video ? "bg-black/45 text-white backdrop-blur-sm" : "bg-card text-foreground shadow-sm";
  return (
    <li
      className={cn(
        "relative w-full shrink-0 overflow-hidden bg-muted shadow-[inset_0_0_0_1px_var(--ui-border)]",
        squircle,
        // Two people share the column's height, so its edges meet the board's; more get a row each and scroll.
        large ? "min-h-0 flex-1" : "aspect-video",
      )}
      style={{ borderRadius: RADIUS, background: video ? undefined : faceTint(person.key) }}
    >
      {video ? (
        // Only the picture: their voice already plays where the call keeps it.
        <CallStream stream={person.video!} muted seed={person.key} mirror={!!person.self && mirrorVideo} fit="cover" />
      ) : (
        <span className="absolute inset-0 flex items-center justify-center pb-3">
          <AvatarOf id={person.key} size={large ? 80 : 44} ring="var(--ui-card)" speaking={speaking} />
        </span>
      )}
      {/* Talking with a camera on: the card itself is ringed, as a meeting's tile is. */}
      {video && speaking && (
        <span aria-hidden className={cn("pointer-events-none absolute inset-0 shadow-[inset_0_0_0_2px_var(--ui-brand)]", squircle)} style={{ borderRadius: RADIUS }} />
      )}
      {time && <span className={cn("absolute end-2.5 top-2.5 flex h-6 items-center rounded-full px-2 text-[12px] font-semibold tabular-nums", chip)}>{time}</span>}
      <span className={cn("absolute bottom-2.5 start-2.5 flex h-6 max-w-[calc(100%-1.25rem)] items-center gap-1 rounded-full px-2 text-[12px] font-medium", chip)}>
        {!person.mic && <MicOff className={cn("size-3.5 shrink-0", !video && "text-brand")} />}
        <span className="truncate">{person.name}</span>
      </span>
    </li>
  );
}
