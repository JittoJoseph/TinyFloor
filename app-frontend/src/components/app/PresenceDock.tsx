"use client";

import { useTranslations } from "next-intl";
import { ChevronRight, Headphones, HeadphoneOff, Mic, MicOff, MonitorUp, MonitorX, PhoneOff, Video, VideoOff } from "web-shared/components/ui/icons";
import { useAuth } from "@/contexts/AuthContext";
import { callManager } from "@/lib/CallManager";
import { useCall } from "@/lib/useCall";
import { useMyNote, useMyStatus } from "@/lib/floor";
import { NoteText } from "./StatusNote";
import { IconButton } from "@/components/ui/IconButton";
import { cn } from "web-shared/lib/utils";
import { useMeetingName, useMyMeeting } from "@/components/meetings/hooks";
import { Clock } from "@/components/meetings/Clock";
import { usePlaceIfAny } from "./place";
import { useRouter } from "@/lib/i18n/navigation";
import { YouMenu } from "./YouMenu";
import { MusicLine } from "./Music";
import { useMusic } from "@/lib/music";
import { AvatarOf, AvatarStack } from "@/components/character/Avatar";

/**
 * You, at the foot of every column — the way Discord keeps you in the corner.
 * While you are in a call, a band above says what you're in, with whom and
 * for how long (a meeting's opens its screen), with the call's own keys; below it, always, your face and status with your microphone,
 * sound to hand (settings are on the rail). Pressing yourself opens your menu, with your
 * status and note in it.
 */
export function PresenceDock({ place, settingsHref }: { place: string; settingsHref: string }) {
  const t = useTranslations("shell");
  const tStatus = useTranslations("status");
  const tControls = useTranslations("controls");
  const tCall = useTranslations("call");
  const tMeetings = useTranslations("meetings");
  const router = useRouter();
  const paths = usePlaceIfAny()?.paths;
  const { user } = useAuth();
  const status = useMyStatus();
  const note = useMyNote();
  const music = useMusic();
  const { peers, meeting, micEnabled, cameraEnabled, speakerEnabled, screenStream } = useCall("peers", "meeting", "micEnabled", "cameraEnabled", "speakerEnabled", "screenStream");
  const myMeeting = useMyMeeting();
  const nameOf = useMeetingName();
  const since = meeting ? (myMeeting?.startedAt ?? null) : (peers[0]?.since ?? null);
  if (!user) return null;
  const inCall = peers.length > 0 || !!meeting;
  // A call shows as on only once you can hear each other; until then, connecting.
  const ready = !!meeting || peers.some((peer) => peer.connected);
  const canShareScreen = inCall && typeof navigator !== "undefined" && !!navigator.mediaDevices?.getDisplayMedia;
  const title = peers.length ? peers.map((peer) => peer.name).join(", ") : myMeeting ? nameOf(myMeeting, place) : place;
  // Who you're with: the call's others, or the meeting's.
  const faces = peers.length
    ? peers.map((peer) => ({ id: peer.id, name: peer.name }))
    : (myMeeting?.members ?? []).filter((one) => one.id !== user.id).map((one) => ({ id: one.id, name: one.name, face: one.face }));

  return (
    <div className="shrink-0 px-2 pb-2">
      <div className="overflow-hidden rounded-[14px] bg-rail [--face-ring:var(--ui-rail)]">
        {inCall && (
          <div className="border-b border-border p-2">
            {/* What you're in, with whom and for how long; a meeting's opens its screen. */}
            <Wrap
              go={meeting && paths?.meetings ? () => router.push(paths.meetings!) : undefined}
              label={tMeetings("open")}
            >
              {faces.length ? (
                <AvatarStack people={faces} size={28} max={2} ring="var(--ui-rail)" />
              ) : (
                <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-foreground/[0.07] text-foreground/70 [&_svg]:size-[15px]">
                  <Video />
                </span>
              )}
              <span className="min-w-0 flex-1 leading-[1.25]">
                <span className="block truncate text-[13px] font-semibold text-foreground">{title}</span>
                <span className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                  <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", ready ? "bg-ok" : "bg-faint")} />
                  <span className="truncate">
                    {ready ? (meeting ? t("inMeeting") : t("inCall")) : tCall("connecting")}
                    {ready && since !== null && <span className="tabular-nums"> · <Clock since={since} /></span>}
                  </span>
                </span>
              </span>
              {meeting && paths?.meetings && <ChevronRight className="size-4 shrink-0 text-muted-foreground rtl:-scale-x-100" />}
            </Wrap>
            {/* The call's keys, each the same width: your camera, your screen, and the way out. */}
            <div className="mt-2 flex gap-1.5">
              <BandKey label={cameraEnabled ? tControls("cameraOff") : tControls("cameraOn")} lit={cameraEnabled} onClick={() => callManager.setCamera(!cameraEnabled)}>
                {cameraEnabled ? <Video /> : <VideoOff />}
              </BandKey>
              {canShareScreen && (
                <BandKey label={screenStream ? tControls("stopSharing") : tControls("shareScreen")} lit={!!screenStream} onClick={() => callManager.setScreen(!screenStream)}>
                  {screenStream ? <MonitorX /> : <MonitorUp />}
                </BandKey>
              )}
              <BandKey
                label={meeting ? tControls("leaveMeeting") : tControls("leaveCall")}
                leave
                onClick={() => (meeting ? callManager.leaveMeeting() : callManager.hangUp())}
              >
                <PhoneOff />
              </BandKey>
            </div>
          </div>
        )}

        <div className="flex items-center gap-1 p-1.5 pe-2">
          <YouMenu
            presence
            settingsHref={settingsHref}
            panel={
              <button
                type="button"
                aria-label={t("you")}
                className="flex w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-[10px] p-1 pe-2 text-start outline-none transition-colors hover:bg-foreground/[0.06] focus-visible:ring-2 focus-visible:ring-ring/60"
              >
                <AvatarOf id={user.id} size={34} presence={status} />
                <span className="min-w-0 leading-[1.25]">
                  <span className="block truncate text-[13.5px] font-semibold text-foreground">{user.displayName}</span>
                  <span className="block truncate text-[12px] text-muted-foreground">
                    {/* What's playing takes the line while it plays; then your note, which says more than your status. */}
                    {music.item && music.playing ? (
                      <MusicLine />
                    ) : note ? (
                      <NoteText note={note} />
                    ) : (
                      tStatus(`${status === "offline" ? "away" : status}.label`)
                    )}
                  </span>
                </span>
              </button>
            }
          />
          <PanelToggle
            on={micEnabled}
            onLabel={tControls("muteMic")}
            offLabel={tControls("unmuteMic")}
            onIcon={<Mic />}
            offIcon={<MicOff />}
            onClick={() => callManager.setMic(!micEnabled)}
          />
          <PanelToggle
            on={speakerEnabled}
            onLabel={tControls("muteSpeaker")}
            offLabel={tControls("unmuteSpeaker")}
            onIcon={<Headphones />}
            offIcon={<HeadphoneOff />}
            onClick={() => callManager.setSpeaker(!speakerEnabled)}
          />
        </div>
      </div>
    </div>
  );
}

/** The band's head: a button when it leads somewhere (a meeting's screen), otherwise just the row. */
function Wrap({ go, label, children }: { go?: () => void; label: string; children: React.ReactNode }) {
  const row = "flex w-full min-w-0 items-center gap-2.5 rounded-[10px] p-1 pe-1.5 text-start";
  if (!go) return <div className={row}>{children}</div>;
  return (
    <button
      type="button"
      onClick={go}
      title={label}
      className={cn(row, "cursor-pointer outline-none transition-colors hover:bg-foreground/[0.06] focus-visible:ring-2 focus-visible:ring-ring/60")}
    >
      {children}
    </button>
  );
}

/** One of the band's keys: as wide as the others; lit while yours is going out, red-tinted to leave. */
function BandKey({ label, lit, leave, onClick, children }: { label: string; lit?: boolean; leave?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={leave ? undefined : !!lit}
      onClick={onClick}
      className={cn(
        "flex h-8 flex-1 cursor-pointer items-center justify-center rounded-[10px] outline-none transition-[background-color,color,transform] [corner-shape:squircle] focus-visible:ring-2 focus-visible:ring-ring/60 active:scale-[0.96] [&_svg]:size-[17px]",
        leave
          ? "bg-destructive/10 text-destructive hover:bg-destructive/16"
          : lit
            ? "bg-foreground text-background hover:bg-foreground/90"
            : "bg-foreground/[0.06] text-foreground/80 hover:bg-foreground/[0.1] hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

/** A control that is on or off, red when off, like Discord's microphone and headset. */
function PanelToggle({
  on,
  onLabel,
  offLabel,
  onIcon,
  offIcon,
  onClick,
  wide,
  highlight,
}: {
  on: boolean;
  onLabel: string;
  offLabel: string;
  onIcon: React.ReactNode;
  offIcon: React.ReactNode;
  onClick: () => void;
  wide?: boolean;
  /** On means something is happening (a camera, a shared screen), so on is the loud state and off is how it rests. */
  highlight?: boolean;
}) {
  return (
    <IconButton
      size="sm"
      bare={false}
      label={on ? onLabel : offLabel}
      aria-pressed={!on}
      onClick={onClick}
      icon={on ? onIcon : offIcon}
      tone="ghost"
      className={cn(
        "size-9 rounded-lg hover:bg-foreground/[0.06] [&_svg]:size-[18px]",
        wide && "h-8 w-auto flex-1 bg-foreground/[0.06] px-3",
        highlight
          ? on && "bg-ok/15 text-ok hover:bg-ok/20 hover:text-ok"
          : !on && "text-destructive hover:bg-destructive/10 hover:text-destructive",
      )}
    />
  );
}
