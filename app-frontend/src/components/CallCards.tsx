"use client";

import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useTranslations } from "next-intl";
import { MonitorUp } from "web-shared/components/ui/icons";
import { useCall } from "@/lib/useCall";
import { callManager, type CallPeer } from "@/lib/CallManager";
import { DUO_INNER, DuoCard, DuoHalf, DuoInset, DuoLarge, LARGE_INNER, type DuoPerson } from "@/components/calls/CallDuo";
import { BoardRow, CardRow } from "@/board/BoardActivity";
import { cn } from "web-shared/lib/utils";
import { Clock } from "@/components/meetings/Clock";
import { useSpeaking } from "@/lib/useSpeaking";
import { CallStream } from "./CallStream";
import { useAuth } from "@/contexts/AuthContext";
import { usePrefs } from "@/lib/prefs";

interface Tile {
  key: string;
  /** Who and what this card shows, so the call knows which video to send in high quality. */
  id?: string;
  screen?: boolean;
  name: string;
  stream: MediaStream | null;
  mic: boolean;
  camera: boolean;
  connected: boolean;
  self?: boolean;
}

/** Swaps the layout inside a view transition where the browser has one, so a card grows into place. */
function transition(update: () => void) {
  if (document.startViewTransition) {
    document.startViewTransition(() => flushSync(update));
  } else {
    update();
  }
}

/**
 * A call between two: one card with both of you, a camera or a screen opening
 * large from it. A meeting has its own stage (components/meetings).
 */
export default function CallCards() {
  const t = useTranslations("call");
  const tc = useTranslations("common");
  const { user } = useAuth();
  const {
    meeting,
    peers,
    localStream,
    screenStream,
    micEnabled,
    cameraEnabled,
    speakerEnabled,
  } = useCall("meeting", "peers", "localStream", "screenStream", "micEnabled", "cameraEnabled", "speakerEnabled");
  const [focused, setFocused] = useState<string | null>(null);
  // Where the keys go once the call is shown the other way (a two-person call, opened or shrunk from the keyboard).
  const duoFrame = useRef<HTMLDivElement>(null);
  const focusTo = useRef<string | null>(null);

  const tiles: Tile[] = [
    {
      key: "self",
      id: user?.id,
      name: tc("you"),
      stream: localStream,
      mic: micEnabled,
      camera: cameraEnabled,
      connected: true,
      self: true,
    },
    ...(screenStream
      ? [
          {
            key: "self-screen",
            name: t("yourScreen"),
            stream: screenStream,
            mic: false,
            camera: true,
            connected: true,
            self: true,
            screen: true,
          },
        ]
      : []),
    ...peers.flatMap((peer) => [
      {
        key: peer.id,
        id: peer.id,
        name: peer.name,
        stream: peer.stream,
        mic: peer.mic,
        camera: peer.camera,
        connected: peer.connected,
      },
      ...(peer.screen && peer.screenStream
        ? [
            {
              key: `${peer.id}-screen`,
              id: peer.id,
              name: t("screenOf", { name: peer.name }),
              stream: peer.screenStream,
              mic: false,
              camera: true,
              connected: peer.connected,
              screen: true,
            },
          ]
        : []),
    ]),
  ];

  // A screen someone starts sharing is what the call turns to: it opens big
  // (unless another screen already is), once; shrink it and it stays small.
  const opened = useRef(new Set<string>());
  const sharedScreens = tiles
    .filter((tile) => tile.screen && !tile.self)
    .map((tile) => tile.key)
    .join(" ");
  useEffect(() => {
    const keys = sharedScreens ? sharedScreens.split(" ") : [];
    const fresh = keys.find((key) => !opened.current.has(key));
    // A screen that stopped is forgotten, so sharing again opens it big again.
    opened.current = new Set(keys);
    if (fresh) setFocused((current) => (current?.endsWith("-screen") && keys.includes(current) ? current : fresh));
  }, [sharedScreens]);

  const focusedTile = tiles.find((tile) => tile.key === focused);

  // Only a picture opens large: once the one open is gone (a camera off), it's the card again, and stays so when it's back.
  const picture = !!focusedTile && (focusedTile.screen || (focusedTile.camera && !!focusedTile.stream?.getVideoTracks().length));
  if (focused && !picture) setFocused(null);

  // Only the enlarged card is worth receiving in high quality.
  const focusedId = focusedTile?.id;
  const focusedScreen = !!focusedTile?.screen;
  useEffect(() => {
    callManager.setFocus(focusedId ? { id: focusedId, kind: focusedScreen ? "screen" : "camera" } : null);
  }, [focusedId, focusedScreen, peers]);

  useEffect(() => {
    if (!focusedTile) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (duoFrame.current?.contains(document.activeElement)) focusTo.current = focusedTile.key;
      transition(() => setFocused(null));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focusedTile]);

  // Opened or shrunk from the keyboard, the keys follow: to the way back, then to what opened it.
  useEffect(() => {
    const to = focusTo.current;
    if (!to) return;
    focusTo.current = null;
    duoFrame.current?.querySelector<HTMLElement>(to === "shrink" ? "[data-shrink]" : `[data-tile="${CSS.escape(to)}"]`)?.focus();
  }, [focused]);

  if (meeting || !peers.length) return null;

  const large = picture ? focusedTile : null;
  const open = (key: string | null) => {
    if (duoFrame.current?.contains(document.activeElement)) focusTo.current = key ? "shrink" : focused;
    transition(() => setFocused(key));
  };
  return (
    <>
      <PeerVoice peer={peers[0]} speakerOn={speakerEnabled} />
      <div
        className={cn(
          "pointer-events-none absolute inset-x-0 top-16 z-40 flex justify-center px-3 sm:top-[4.75rem]",
          large && "bottom-24 items-center sm:bottom-28 md:px-10",
        )}
      >
        <div ref={duoFrame} style={{ viewTransitionName: "call-duo" }} className={cn("flex justify-center", large ? "w-full" : "w-full max-w-[21rem]")}>
          {large ? (
            <Large tile={large} tiles={tiles} peer={peers[0]} onOpen={open} shrink={t("shrink")} />
          ) : (
            <Duo peer={peers[0]} self={tiles[0]} tiles={tiles} enlarge={t("enlarge")} onOpen={open} />
          )}
        </div>
      </div>
    </>
  );
}

/** Their voice, from an audio element of its own, whichever way the call is shown: the cameras play silent. */
function PeerVoice({ peer, speakerOn }: { peer: CallPeer; speakerOn: boolean }) {
  const audio = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    if (audio.current && audio.current.srcObject !== peer.stream) audio.current.srcObject = peer.stream;
  }, [peer.stream]);
  return <audio ref={audio} autoPlay muted={!speakerOn} />;
}

/** A tile's camera (or screen), playing, when it has one on; otherwise nothing, and the card shows their colour and face. A screen is shown whole. */
function useCamera(tile: Tile) {
  const { mirrorVideo } = usePrefs();
  const on = tile.camera && !!tile.stream?.getVideoTracks().length;
  return on ? (
    <CallStream stream={tile.stream} muted seed={tile.id ?? tile.key} mirror={!!tile.self && !tile.screen && mirrorVideo} fit={tile.screen ? "contain" : "cover"} />
  ) : null;
}

/**
 * A call with one other person: one card in two halves (components/calls/CallDuo),
 * theirs saying it's still connecting until it isn't, yours how long it's been
 * on. Below them, while it's going on: their shared screen (or yours), and the
 * call's board when they're on it.
 */
function Duo({ peer, self, tiles, enlarge, onOpen }: { peer: CallPeer; self: Tile; tiles: Tile[]; enlarge: string; onOpen: (key: string) => void }) {
  const t = useTranslations("call");
  const tc = useTranslations("common");
  const them = tiles.find((tile) => tile.key === peer.id)!;
  const theirs = useSpeaking(peer.stream, peer.mic && peer.connected);
  const yours = useSpeaking(self.stream, self.mic);
  const theirCamera = useCamera(them);
  const yourCamera = useCamera(self);
  // Theirs before yours: a screen they share is the one to look at.
  const screen = tiles.find((tile) => tile.screen && !tile.self) ?? tiles.find((tile) => tile.screen);
  return (
    <DuoCard
      rows={
        <>
          <CardRow
            shown={!!screen}
            icon={<MonitorUp />}
            line={screen?.name ?? ""}
            action={t("view")}
            onAction={() => screen && onOpen(screen.key)}
            tile={screen?.key}
            radius={DUO_INNER}
          />
          <BoardRow radius={DUO_INNER} />
        </>
      }
    >
      <DuoHalf
        person={{ id: peer.id, name: peer.name, video: theirCamera, mic: peer.mic, speaking: theirs }}
        label={peer.name}
        note={peer.connected ? undefined : t("connecting")}
        dim={!peer.connected}
        open={{ label: enlarge, onOpen: () => onOpen(peer.id), tile: peer.id }}
      />
      <DuoHalf
        person={{ id: self.id ?? "self", name: self.name, video: yourCamera, mic: self.mic, speaking: yours }}
        label={tc("you")}
        note={peer.connected ? <Clock since={peer.since ?? null} /> : undefined}
        open={{ label: enlarge, onOpen: () => onOpen(self.key), tile: self.key }}
      />
    </DuoCard>
  );
}

/** One camera or screen of a call between two, large (CallDuo's DuoLarge), with the rest of the call small in its corner. */
function Large({ tile, tiles, peer, onOpen, shrink }: { tile: Tile; tiles: Tile[]; peer: CallPeer; onOpen: (key: string | null) => void; shrink: string }) {
  const { mirrorVideo } = usePrefs();
  return (
    <DuoLarge
      label={<span className="truncate">{tile.name}</span>}
      micOff={!tile.screen && !tile.mic}
      note={peer.connected ? <Clock since={peer.since ?? null} /> : undefined}
      shrink={{ label: shrink, onShrink: () => onOpen(null) }}
      insets={tiles
        .filter((one) => one !== tile)
        .map((one) => (
          <Inset key={one.key} tile={one} onOpen={() => onOpen(one.key)} />
        ))}
      rows={<BoardRow radius={LARGE_INNER} />}
    >
      <CallStream
        stream={tile.stream}
        muted
        seed={tile.id ?? tile.key}
        mirror={!!tile.self && !tile.screen && mirrorVideo}
        fit={tile.screen ? "contain" : "cover"}
      />
    </DuoLarge>
  );
}

function Inset({ tile, onOpen }: { tile: Tile; onOpen: () => void }) {
  const speaking = useSpeaking(tile.stream, !tile.screen && tile.mic && tile.connected);
  const camera = useCamera(tile);
  const person: DuoPerson = { id: tile.id ?? tile.key, name: tile.name, video: camera, mic: tile.screen || tile.mic, speaking };
  return <DuoInset person={person} label={tile.name} onOpen={onOpen} />;
}
