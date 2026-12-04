"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { AnimatePresence, motion, useReducedMotion, type Transition } from "motion/react";
import { useTranslations } from "next-intl";
import { Check, Desk, Mic, MicOff, MonitorUp, MonitorX, Office, PhoneOff, UserPlus, Video, Volume2, VolumeX, Whiteboard } from "web-shared/components/ui/icons";
import { IconButton } from "@/components/ui/IconButton";
import { callManager } from "@/lib/CallManager";
import { useCall } from "@/lib/useCall";
import { setInCall } from "@/lib/floor";
import { useAuth } from "@/contexts/AuthContext";
import { deskOf, goToMyDesk, useDesks } from "@/lib/desks";
import { CameraRested } from "@/components/meetings/CameraRested";
import { MicMutedHint } from "@/components/meetings/MicMutedHint";
import { boards } from "@/lib/boards";
import { useBoardActivity } from "@/board/BoardActivity";
import { cn } from "web-shared/lib/utils";
import { MusicKey, YouKey, YouPanel } from "@/components/room/DockYou";
import { MusicPanel } from "@/components/app/Music";
import { track } from "web-shared/lib/analytics";
import { DemoPanel, HereKey, HerePanel } from "@/components/room/DockHere";
import { findDeskToDecorate, useDecorate } from "@/lib/decorate";

/** The dock's buttons: compact rounded squares. */
const KEY = "size-9 rounded-[10px]";
/** How wide the dock opens, at the least: its panel's width. */
const OPEN_WIDTH = 304;
/** The dock's own border, either side, on top of what it holds. */
const BORDER = 2;
/** The dock's shape: a quick ease-out for each of its two moves, which barely overlap. */
const EASE = [0.32, 0.72, 0, 1] as const;
const WIDEN: Transition = { duration: 0.2, ease: EASE };
const RISE: Transition = { duration: 0.26, ease: EASE };
const FALL: Transition = { duration: 0.2, ease: [0.4, 0, 0.2, 1] };
/** How far into one move the next starts. */
const STEP = 0.14;
const KEY_IN: Transition = { type: "spring", stiffness: 600, damping: 36 };

type Panel = "you" | "music" | "here";
const PANELS: Panel[] = ["you", "music", "here"];

/** The dock's corners: at rest, and open into a panel. */
const RADIUS = 16;
const RADIUS_OPEN = 20;

/**
 * An element's size as laid out, kept up to date: what the dock's shape is
 * sprung to. Measured again before paint whenever `content` changes, so a
 * panel just put in is sized in the same frame it opens in, not one after.
 */
function useSize(ref: RefObject<HTMLElement | null>, content?: unknown): { width: number; height: number } {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => setSize((now) => (now.width === element.offsetWidth && now.height === element.offsetHeight ? now : { width: element.offsetWidth, height: element.offsetHeight }));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, content]);
  return size;
}

/**
 * The dock at the foot of the floor: a card of its own, floating just above
 * the floor's bottom edge in the same surface as everything else over the
 * floor (the prompt above it, the meeting bar), as compact as its keys. It
 * holds only what the moment needs:
 * - on the floor: you, your microphone, the way back to your desk, how many
 *   are here (and Invite while it's worth asking: an office nobody else has
 *   joined); in the demo office, Your office, which leads
 *   to making one;
 * - in a call: the call's own keys (microphone, camera and screen to switch
 *   on when there's something to see, speaker) and hanging up; you, your
 *   desk and the count step out until it ends;
 * - decorating your desk: nothing, out of a call (the desk's panel has the rest); in one, the call's keys.
 * Keys come and go with a quick scale and fade while the others slide over.
 *
 * Pressing you or the count opens the dock itself, in two moves, never both
 * at once: out to the panel's width, then up to its height (DockYou's,
 * DockHere's, measured); closing, straight down first, then in to the keys'
 * width. Where the keys are as wide as the panel, it only rises and falls.
 * The panel is laid out at its own width from the start and uncovered as the
 * dock grows, so nothing in it reflows; what's in it fades in as it rises
 * and out first as it falls. Going from one panel to the other only changes
 * the height. It folds back when you're done, press elsewhere or press
 * Escape, and when a call starts. Only two sizes move (the dock's width,
 * the panel's height), on short tweens.
 */
export default function ControlBar({
  userId,
  onInvite,
  inviteLabel,
  inviteShown = false,
  copied = false,
  demo = false,
}: {
  userId: string;
  /** Inviting people, when this place can. */
  onInvite?: () => void;
  inviteLabel?: string;
  /** Invite as a key of its own, at rest. */
  inviteShown?: boolean;
  /** The invite link just landed on the clipboard. */
  copied?: boolean;
  /** The demo office: in place of the count, Your office, which leads to making one. */
  demo?: boolean;
}) {
  const t = useTranslations("controls");
  const tShell = useTranslations("shell");
  const { peers, meeting, micEnabled, cameraEnabled, speakerEnabled, screenStream } = useCall();
  const inCall = peers.length > 0 || !!meeting;
  // Phones and some browsers cannot share a screen, so the button only exists where it works.
  const canShareScreen = inCall && typeof navigator !== "undefined" && !!navigator.mediaDevices?.getDisplayMedia;
  const reduce = useReducedMotion() ?? false;
  const { desk: decorating } = useDecorate();
  const [panel, setPanel] = useState<Panel | null>(null);
  // Someone else on the call's board: its key says so with a dot, as the call's card says it in words.
  const boardBusy = !!useBoardActivity();
  const shown = inCall || decorating ? null : panel;
  const away = !!decorating && !inCall;
  // What the panel holds: kept while the dock folds down, let go once it has.
  const [held, setHeld] = useState<Panel | null>(null);
  const [fresh, setFresh] = useState(0);
  if (shown && held !== shown) setHeld(shown);
  const box = useRef<HTMLDivElement>(null);
  const keysRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const keys = useSize(keysRef);
  const content = useSize(contentRef, held);
  const openWidth = Math.max(OPEN_WIDTH, keys.width);
  const toggle = (which: Panel) => {
    if (panel !== which) track("dock_panel_opened", { panel: which });
    setPanel((now) => (now === which ? null : which));
  };
  const done = useCallback(() => setPanel(null), []);
  // Opening from a closed dock, it rises once it has widened; going from one panel to the other, or a
  // panel changing its height (a note's choices opening), it moves at once.
  const [wasShown, setWasShown] = useState<Panel | null>(null);
  const [rising, setRising] = useState(false);
  if (wasShown !== shown) {
    setWasShown(shown);
    setRising(!!shown && !wasShown);
  }
  const widens = keys.width < openWidth;
  const riseDelay = rising && widens ? STEP : 0;
  const widthMove: Transition = reduce ? { duration: 0 } : shown ? WIDEN : { ...WIDEN, delay: widens ? STEP + 0.04 : 0 };
  const heightMove: Transition = reduce ? { duration: 0 } : shown ? { ...RISE, delay: riseDelay } : FALL;

  // Everyone sees "in a call" while you are in one, and your own status again after.
  const wasInCall = useRef(inCall);
  useEffect(() => {
    if (wasInCall.current === inCall) return;
    wasInCall.current = inCall;
    setInCall(inCall);
  }, [inCall]);

  // Open, it folds back when you press anywhere else (the floor too) or Escape.
  useEffect(() => {
    if (!shown) return;
    const away = (event: PointerEvent) => !box.current?.contains(event.target as Node) && setPanel(null);
    const key = (event: KeyboardEvent) => event.key === "Escape" && setPanel(null);
    window.addEventListener("pointerdown", away);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointerdown", away);
      window.removeEventListener("keydown", key);
    };
  }, [shown]);

  // The keys for this moment, in order, each with a key of its own so they come and go one by one.
  const items: Array<[string, ReactNode]> = [];
  const mic = (
    <IconButton
      label={micEnabled ? t("muteMic") : t("unmuteMic")}
      tone={micEnabled ? "soft" : "off"}
      className={KEY}
      aria-pressed={!micEnabled}
      onClick={() => callManager.setMic(!micEnabled)}
      icon={micEnabled ? <Mic /> : <MicOff />}
    />
  );
  if (inCall) {
    items.push(["mic", mic]);
    items.push([
      "camera",
      <IconButton
        key="camera"
        label={cameraEnabled ? t("cameraOff") : t("cameraOn")}
        tone={cameraEnabled ? "solid" : "ghost"}
        className={KEY}
        aria-pressed={cameraEnabled}
        onClick={() => callManager.setCamera(!cameraEnabled)}
        icon={<Video />}
      />,
    ]);
    if (canShareScreen)
      items.push([
        "screen",
        <IconButton
          key="screen"
          label={screenStream ? t("stopSharing") : t("shareScreen")}
          tone={screenStream ? "solid" : "ghost"}
          className={KEY}
          aria-pressed={!!screenStream}
          onClick={() => callManager.setScreen(!screenStream)}
          icon={screenStream ? <MonitorX /> : <MonitorUp />}
        />,
      ]);
    // The call's own board, or the meeting's: opened for you; the others see you're on it (board/BoardActivity).
    const board = boards.forCall({ meeting, peers });
    if (board)
      items.push([
        "board",
        <IconButton
          key="board"
          label={t("openBoard")}
          tone="ghost"
          className={KEY}
          onClick={() => boards.open(board)}
          icon={<Whiteboard />}
          mark={boardBusy ? <span aria-hidden className="absolute end-1 top-1 size-2 rounded-full bg-ok shadow-[0_0_0_2px_var(--ui-card)]" /> : undefined}
        />,
      ]);
    items.push([
      "speaker",
      <IconButton
        key="speaker"
        label={speakerEnabled ? t("muteSpeaker") : t("unmuteSpeaker")}
        tone={speakerEnabled ? "ghost" : "off"}
        className={KEY}
        aria-pressed={!speakerEnabled}
        onClick={() => callManager.setSpeaker(!speakerEnabled)}
        icon={speakerEnabled ? <Volume2 /> : <VolumeX />}
      />,
    ]);
    items.push(["divider-call", <Divider key="divider-call" />]);
    items.push([
      "hangup",
      <IconButton
        key="hangup"
        label={meeting ? t("leaveMeeting") : t("leaveCall")}
        tone="danger"
        className="h-9 w-12 rounded-[10px]"
        onClick={() => (meeting ? callManager.leaveMeeting() : callManager.hangUp())}
        icon={<PhoneOff />}
      />,
    ]);
  } else {
    items.push(["you", <YouKey key="you" open={shown === "you"} onToggle={() => toggle("you")} />]);
    items.push(["divider-you", <Divider key="divider-you" />]);
    items.push(["mic", mic]);
    items.push(["divider-floor", <Divider key="divider-floor" />]);
    items.push(["desk", <BackToDesk key="desk" />]);
    items.push(["music", <MusicKey key="music" open={shown === "music"} onToggle={() => toggle("music")} />]);
    items.push(["here", <HereKey key="here" userId={userId} open={shown === "here"} onToggle={() => toggle("here")} label={demo ? tShell("yourOffice") : undefined} icon={demo ? <Office className="size-[18px]" /> : undefined} />]);
    if (inviteShown && onInvite)
      items.push([
        "invite",
        <button
          key="invite"
          type="button"
          onClick={onInvite}
          data-settle="invite"
          className="flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-[10px] px-3 text-[13px] font-medium text-foreground outline-none transition-colors hover:bg-foreground/[0.06] focus-visible:ring-2 focus-visible:ring-ring/60"
        >
          {copied ? <Check className="size-4" /> : <UserPlus className="size-4" />}
          {inviteLabel}
        </button>,
      ]);
  }

  return (
    <div
      ref={box}
      // Decorating your desk, out of a call, the dock steps out of the picture altogether.
      aria-hidden={away || undefined}
      inert={away}
      className={cn(
        "absolute bottom-2 left-1/2 z-50 max-w-[calc(100%-1rem)] -translate-x-1/2 on-floor transition-[opacity,translate] duration-200 md:bottom-[7px]",
        away && "pointer-events-none translate-y-3 opacity-0",
      )}
    >
      <AnimatePresence>
        {!shown && (
          <motion.div key="rested" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.08 } }}>
            <div className="absolute bottom-full left-1/2 mb-2.5 flex -translate-x-1/2 flex-col items-center gap-2">
              <MicMutedHint />
              <CameraRested />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <motion.div
        initial={false}
        // Before the keys are measured, as wide as they are; after, sprung between their width and the panel's.
        animate={keys.width ? { width: (shown ? openWidth : keys.width) + BORDER, borderRadius: shown ? RADIUS_OPEN : RADIUS } : undefined}
        transition={widthMove}
        style={{ borderRadius: RADIUS }}
        className="relative max-w-full border border-border bg-card/95 text-foreground shadow-float backdrop-blur-md [--face-ring:var(--ui-card)]"
      >
        <div className="overflow-hidden rounded-[inherit]">
          {/* The panel's room, sprung to its height; the panel inside at its own width, centred, uncovered as the dock grows. */}
          <motion.div
            initial={false}
            animate={{ height: shown ? content.height : 0 }}
            transition={heightMove}
            onAnimationComplete={() => {
              if (shown) return rising && setRising(false);
              // Folded away: let it go, and start it afresh (nothing unfolded) for next time, while nothing moves.
              setHeld(null);
              setFresh((now) => now + 1);
            }}
            className="relative"
          >
            <div ref={contentRef} className="absolute bottom-0 left-1/2 -translate-x-1/2" style={{ width: openWidth }}>
              {/* Both panels are always there, hidden but for the one showing, so opening only uncovers one. */}
              {PANELS.map((which) => {
                const showing = held === which;
                return (
                  <motion.div
                    key={`${which}-${fresh}`}
                    hidden={!showing}
                    initial={false}
                    animate={
                      showing && shown
                        ? { opacity: 1, y: 0, transition: { duration: 0.18, delay: reduce ? 0 : riseDelay + 0.08, ease: EASE } }
                        : { opacity: 0, y: reduce ? 0 : 6, transition: { duration: showing ? 0.08 : 0 } }
                    }
                  >
                    {which === "you" ? (
                      <YouPanel onDone={done} />
                    ) : which === "music" ? (
                      <MusicPanel />
                    ) : demo ? (
                      <DemoPanel onDone={done} />
                    ) : (
                      <HerePanel userId={userId} onInvite={onInvite} copied={copied} onDone={done} />
                    )}
                    <div aria-hidden className="mx-2 border-t border-border" />
                  </motion.div>
                );
              })}
            </div>
          </motion.div>
          <div ref={keysRef} className="mx-auto flex w-max items-center gap-1 p-1.5">
            <AnimatePresence initial={false} mode="popLayout">
              {items.map(([id, node]) => (
                <motion.div
                  key={id}
                  layout="position"
                  initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.6 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.6 }}
                  transition={reduce ? { duration: 0 } : KEY_IN}
                  className="flex shrink-0 items-center"
                >
                  {node}
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        </div>
      </motion.div>
    </div>
  );
}

/**
 * Back to your desk: walks you there and sits you down, from anywhere on the
 * floor. Without one, where you can have one, it finds you a free one to make
 * yours (lib/decorate); at it, it rests and says so.
 */
function BackToDesk() {
  const tDesk = useTranslations("desk");
  const tYou = useTranslations("you");
  const { user } = useAuth();
  const { desks, seat, canClaim, ready } = useDesks();
  const mine = user ? deskOf(desks, user.id) : undefined;
  const there = !!mine && seat === mine.seat;
  // Not before the floor has said whose desks are whose: you may well have one.
  const finds = ready && !mine && canClaim;
  const resting = there || (!mine && !finds);
  const label = mine || !ready ? (there ? tYou("atDesk") : tDesk("goTo")) : finds ? tYou("findDesk") : `${tYou("noDeskTitle")}. ${tYou("noDesk")}`;
  return (
    <IconButton
      label={label}
      className={cn(KEY, resting && "cursor-default opacity-40 hover:bg-transparent hover:text-muted-foreground")}
      aria-disabled={resting}
      onClick={() => (mine ? !there && goToMyDesk() : finds && findDeskToDecorate())}
      icon={<Desk />}
    />
  );
}

function Divider() {
  return <span aria-hidden className="mx-0.5 h-5 w-px bg-border" />;
}
