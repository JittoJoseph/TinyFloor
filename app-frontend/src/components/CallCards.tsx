"use client";

import { AvatarOf } from "@/components/character/Avatar";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { flushSync } from "react-dom";
import { useTranslations } from "next-intl";
import { Maximize2, MicOff, Minimize2, MonitorUp } from "web-shared/components/ui/icons";
import { useCall } from "@/lib/useCall";
import { callManager, type CallPeer } from "@/lib/CallManager";
import { DUO_INNER, DuoCard, DuoHalf, DuoInset, DuoLarge, LARGE_INNER, type DuoPerson } from "@/components/calls/CallDuo";
import { BoardRow, CardRow } from "@/board/BoardActivity";
import { cn } from "web-shared/lib/utils";
import { clock, useElapsed } from "@/components/meetings/hooks";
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

/** Rows each headcount wraps into: two cards a row on phones, three from sm up. */
const ROWS = [
  "[--rows:1]",
  "[--rows:1]",
  "[--rows:2] sm:[--rows:1]",
  "[--rows:2]",
  "[--rows:3] sm:[--rows:2]",
  "[--rows:3] sm:[--rows:2]",
  "[--rows:4] sm:[--rows:3]",
  "[--rows:4] sm:[--rows:3]",
  "[--rows:5] sm:[--rows:3]",
];

/**
 * A card is as wide as a full row of them allows, but never so tall that the
 * grid runs past the top part of the screen; the grid is exactly one full row
 * wide, so a short last row wraps and centres on its own.
 */
const GRID = {
  "--card":
    "min(20rem, (100vw - 2rem - (var(--cols) - 1) * 0.75rem) / var(--cols), (40vh - (var(--rows) - 1) * 0.75rem) / var(--rows) * 16 / 9)",
  maxWidth: "calc(var(--cols) * var(--card) + (var(--cols) - 1) * 0.75rem)",
} as CSSProperties;

/** Swaps the layout inside a view transition where the browser has one, so a card grows into place. */
function transition(update: () => void) {
  if (document.startViewTransition) {
    document.startViewTransition(() => flushSync(update));
  } else {
    update();
  }
}

/**
 * Everyone on the call or at the table, you first and then in the order they
 * joined, with a shared screen right after the person sharing it. Clicking a
 * card enlarges it and sets the others aside; clicking it again puts it back.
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
  } = useCall();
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

  // Between two, only a picture opens large: once the one open is gone (a camera off), it's the card again, and stays so when it's back.
  const duo = !meeting && peers.length === 1;
  const picture = !!focusedTile && (focusedTile.screen || (focusedTile.camera && !!focusedTile.stream?.getVideoTracks().length));
  if (duo && focused && !picture) setFocused(null);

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

  // A meeting has its own stage and card (components/meetings); these are a call's.
  if (meeting || !peers.length) return null;

  // Two people: one card, them and you, cameras or faces, with what's going on (a screen, the board) growing out of its foot.
  // A camera or a screen pressed there opens large, the card grown, the rest small in its corner; shrunk, it's the card again.
  if (peers.length === 1) {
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

  // Until someone shows something (a camera, a screen), a call is voices: a
  // strip of who is on it, not a wall of cards.
  const showing = tiles.some((tile) => tile.screen || (tile.camera && !!tile.stream?.getVideoTracks().length));
  if (!showing) {
    return (
      <div className="pointer-events-none absolute inset-x-0 top-16 z-40 flex justify-center px-3 sm:top-[4.75rem]">
        <ul aria-label={t("onCall")} className="pointer-events-auto flex max-w-full flex-wrap justify-center gap-1.5">
          {tiles.map((tile) => (
            <CallChip
              key={tile.key}
              tile={tile}
              muted={!!tile.self || !speakerEnabled}
              micOff={t("micOff")}
              connecting={t("connecting")}
            />
          ))}
        </ul>
      </div>
    );
  }

  return (
    <div
      className={`absolute inset-x-0 top-16 sm:top-[4.75rem] z-40 px-3 sm:px-4 pointer-events-none ${
        focusedTile ? "bottom-28 md:px-10 flex items-center justify-center" : ""
      }`}
    >
      <div
        className={
          focusedTile
            ? "contents"
            : `mx-auto flex flex-wrap justify-center gap-3 [--cols:2] sm:[--cols:3] ${
                ROWS[Math.min(tiles.length, ROWS.length) - 1]
              }`
        }
        style={focusedTile ? undefined : GRID}
      >
        {tiles.map((tile) => (
          <CallCard
            key={tile.key}
            tile={tile}
            muted={!!tile.self || !!tile.screen || !speakerEnabled}
            focused={tile === focusedTile}
            hidden={!!focusedTile && tile !== focusedTile}
            label={tile === focusedTile ? t("shrink") : t("enlarge")}
            micOff={t("micOff")}
            onToggle={() =>
              transition(() =>
                setFocused((current) => (current === tile.key ? null : tile.key)),
              )
            }
          />
        ))}
      </div>
    </div>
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
  const elapsed = useElapsed(peer.connected ? (peer.since ?? null) : null);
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
        note={peer.connected ? clock(elapsed) : undefined}
        open={{ label: enlarge, onOpen: () => onOpen(self.key), tile: self.key }}
      />
    </DuoCard>
  );
}

/** One camera or screen of a call between two, large (CallDuo's DuoLarge), with the rest of the call small in its corner. */
function Large({ tile, tiles, peer, onOpen, shrink }: { tile: Tile; tiles: Tile[]; peer: CallPeer; onOpen: (key: string | null) => void; shrink: string }) {
  const { mirrorVideo } = usePrefs();
  const elapsed = useElapsed(peer.connected ? (peer.since ?? null) : null);
  return (
    <DuoLarge
      label={<span className="truncate">{tile.name}</span>}
      micOff={!tile.screen && !tile.mic}
      note={peer.connected ? clock(elapsed) : undefined}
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

/**
 * Someone on a voice call: their face, their name, and a ring while they
 * speak. Their voice plays from an audio element of its own.
 */
function CallChip({ tile, muted, micOff, connecting }: { tile: Tile; muted: boolean; micOff: string; connecting: string }) {
  const speaking = useSpeaking(tile.stream, tile.mic && tile.connected);
  const audio = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    if (audio.current && audio.current.srcObject !== tile.stream) audio.current.srcObject = tile.stream;
  }, [tile.stream]);
  return (
    <li className="flex h-11 items-center gap-2 rounded-full border border-border bg-card/92 py-1 pe-3.5 ps-1 shadow-float backdrop-blur-md [--face-ring:var(--ui-card)]">
      {!tile.self && <audio ref={audio} autoPlay muted={muted} />}
      <AvatarOf id={tile.id ?? tile.key} size={34} speaking={speaking} className={tile.connected ? undefined : "opacity-50"} />
      <span className="max-w-[9rem] truncate text-[13px] font-semibold text-foreground">{tile.name}</span>
      {/* Until their voice reaches you: what you say may not reach them yet either. */}
      {!tile.connected ? (
        <span role="status" className="shrink-0 text-[12px] text-muted-foreground">{connecting}</span>
      ) : (
        !tile.mic && <MicOff className="size-3.5 shrink-0 text-brand" aria-label={micOff} />
      )}
    </li>
  );
}

function CallCard({
  tile,
  muted,
  focused,
  hidden,
  label,
  micOff,
  onToggle,
}: {
  tile: Tile;
  muted: boolean;
  focused: boolean;
  hidden: boolean;
  label: string;
  micOff: string;
  onToggle: () => void;
}) {
  const { mirrorVideo: mirror } = usePrefs();
  const speaking = useSpeaking(
    tile.stream,
    !tile.screen && tile.mic && tile.connected,
  );

  return (
    <button
      type="button"
      hidden={hidden}
      onClick={onToggle}
      title={label}
      aria-label={`${tile.name}. ${label}`}
      aria-pressed={focused}
      style={{ viewTransitionName: `tile-${tile.key}` }}
      className={`group cursor-pointer pointer-events-auto relative block shrink-0 aspect-video overflow-hidden ring-2 transition-shadow duration-200 ${
        focused
          ? "w-[min(100%,calc((var(--app-height)-14rem)*16/9))] sm:w-[min(100%,calc((var(--app-height)-12.5rem)*16/9))] rounded-3xl shadow-2xl"
          : "w-[var(--card)] rounded-2xl shadow-lg hover:shadow-xl"
      } ${
        tile.screen
          ? "bg-[#1c1c1e] ring-ok"
          : `bg-card ${speaking ? "ring-brand" : "ring-card/80"}`
      }`}
    >
      <CallStream
        stream={tile.stream}
        muted={muted}
        hidden={!tile.camera}
        seed={tile.id ?? tile.key}
        mirror={!!tile.self && !tile.screen && mirror}
        fit={tile.screen ? "contain" : "cover"}
      />
      {!tile.connected && (
        <div className="absolute inset-0 bg-card flex items-center justify-center">
          <div className="w-5 h-5 border-2 border-foreground border-t-transparent rounded-full animate-spin" />
        </div>
      )}
      <span
        aria-hidden="true"
        className={`absolute top-2 end-2 w-7 h-7 rounded-full bg-card/90 backdrop-blur-sm text-foreground shadow-sm flex items-center justify-center transition-opacity duration-200 ${
          focused ? "opacity-70 group-hover:opacity-100" : "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
        }`}
      >
        {focused ? (
          <Minimize2 className="w-3.5 h-3.5" />
        ) : (
          <Maximize2 className="w-3.5 h-3.5" />
        )}
      </span>
      <span
        className={`absolute start-2 bottom-2 max-w-[calc(100%-1rem)] flex items-center gap-1.5 rounded-full backdrop-blur-sm px-2.5 py-1 text-[12px] font-semibold shadow-sm ${
          tile.screen
            ? "bg-ok text-white"
            : "bg-card/90 text-foreground"
        }`}
      >
        {tile.screen && (
          <MonitorUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        )}
        {!tile.screen && !tile.mic && (
          <MicOff
            className="w-3.5 h-3.5 shrink-0 text-brand"
            aria-label={micOff}
          />
        )}
        <span className="truncate">{tile.name}</span>
      </span>
    </button>
  );
}
