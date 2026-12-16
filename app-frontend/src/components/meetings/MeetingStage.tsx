"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { AnimatePresence, motion, usePresence, useReducedMotion } from "motion/react";
import {
  HeadphoneOff,
  Maximize2,
  Mic,
  MicOff,
  MessageSquare,
  MonitorUp,
  MonitorX,
  PhoneOff,
  Smile,
  UserPlus,
  Users,
  Video,
  VideoOff,
  Whiteboard,
} from "web-shared/components/ui/icons";
import type { MeetingInfo, MeetingPerson, MeetingReaction } from "shared-protocol/messages";
import { callManager } from "@/lib/CallManager";
import { useCall } from "@/lib/useCall";
import { useAuth } from "@/contexts/AuthContext";
import { usePrefs } from "@/lib/prefs";
import { SPRING_STAGE, STAGE_GLIDE_EASE, STAGE_GLIDE_MS } from "@/lib/ease";
import type { Stage } from "@/lib/meetingStage";
import { featuredLayout, gridLayout, type Box } from "@/lib/stageLayout";
import { AvatarStack } from "@/components/character/Avatar";
import { boards } from "@/lib/boards";
import { BoardPill } from "@/board/BoardActivity";
import { dock } from "@/components/ui/bezel";
import { cn } from "web-shared/lib/utils";
import { MeetingTile, TILE_SURFACE } from "./MeetingTile";
import { MeetingPeople } from "./MeetingPeople";
import { MeetingChat } from "./MeetingChat";
import { FloatingReactions, ReactionPicker } from "./MeetingReactions";
import { useMeetingChat } from "@/lib/meetingChat";
import { useMeetingName } from "./hooks";
import { Clock } from "./Clock";
import { VideoPausedNote } from "./MeetingHours";
import { CameraRested } from "./CameraRested";
import { MicMutedHint } from "./MicMutedHint";
import { MeetingLinkNote } from "./MeetingLinkNote";

/** A side panel's width (people, chat), with the gap before it. */
const PANEL = 340 + 12;
/**
 * Others in the grid while a panel takes room beside it: fewer, and no
 * sharper for being fewer (meetingStage), so opening the chat never costs more.
 */
const GRID_BESIDE_PANEL = 5;
/** Below this the stage is a phone's: squarer cards, a strip under a screen, panels over the stage. */
const NARROW = 600;
/** From this the stage has room for a panel beside it; short of it, a panel covers the stage. */
const ROOM_BESIDE = 940;
const RTL = new Set(["ar", "he"]);

export type MeetingPanel = "people" | "chat" | null;

/** Someone else's media, as the stage needs it (SfuMeeting's MeetingPeer has it all). */
export interface StagePeer {
  camera: MediaStream | null;
  cameraOn: boolean;
  mic: boolean;
  audio: MediaStream | null;
  screenStream: MediaStream | null;
}

/** The size of a box, as it changes. */
function useBox<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setBox({ width: Math.round(entry.contentRect.width), height: Math.round(entry.contentRect.height) }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, box] as const;
}

/**
 * A key on the bar. `soft` is the ordinary state; `lit` is something of
 * yours turned on and going out (your camera, your screen) or a panel open;
 * `off` is the one state worth a warning, your mic muted.
 */
function Key({
  label,
  tone = "soft",
  pressed,
  badge,
  onClick,
  className,
  children,
  ...rest
}: {
  label: string;
  tone?: "soft" | "lit" | "off";
  pressed?: boolean;
  /** A count in the corner (unread messages). */
  badge?: number;
  onClick?: () => void;
  className?: string;
  children: ReactNode;
} & Record<`data-${string}`, string | boolean>) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      onClick={onClick}
      {...rest}
      className={cn(
        "squircle relative flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-[16px] outline-none transition-[background-color,color,transform] duration-150 active:scale-[0.94] focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-5",
        tone === "lit" && "bg-foreground text-background hover:bg-foreground/90",
        tone === "soft" && "bg-muted text-foreground hover:bg-foreground/[0.09]",
        tone === "off" && "bg-destructive/12 text-destructive hover:bg-destructive/18",
        className,
      )}
    >
      {children}
      <AnimatePresence>
        {!!badge && (
          <motion.span
            key="badge"
            initial={{ transform: "scale(0.4)", opacity: 0 }}
            animate={{ transform: "scale(1)", opacity: 1 }}
            exit={{ transform: "scale(0.4)", opacity: 0 }}
            transition={{ duration: 0.18, ease: [0.2, 0.8, 0.2, 1] }}
            className="absolute -end-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-foreground px-1 text-[10.5px] font-semibold tabular-nums text-background ring-2 ring-card"
          >
            {badge > 9 ? "9+" : badge}
          </motion.span>
        )}
      </AnimatePresence>
    </button>
  );
}

/** One card on the stage: where it goes, and what's in it at the size it's drawn. */
interface Card {
  key: string;
  box: Box;
  node: (compact: boolean) => ReactNode;
}

const EASE_OUT = "cubic-bezier(0.2, 0.8, 0.2, 1)";
const EASE_IN = "cubic-bezier(0.4, 0, 1, 1)";
const placed = (box: Box) => `translate(${box.x}px, ${box.y}px) scale(1, 1)`;
// A touch smaller, about its middle (the card scales from its top left corner).
const shrunk = (box: Box) => `translate(${box.x + box.width * 0.03}px, ${box.y + box.height * 0.03}px) scale(0.94, 0.94)`;

/**
 * A card on the stage, at its box. It moves by transform alone, which the browser animates
 * itself: the card takes its new size at once and is drawn from where it showed (at the size it
 * showed) to its new place, so a glide costs no layout or script per frame however many cards
 * move. A glide cut short starts the next from wherever the card is.
 */
function StageCard({ box, delay, reduce, children }: { box: Box; delay: number; reduce: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const shown = useRef<Box | null>(null);
  const move = useRef<Animation | null>(null);
  const leaving = useRef<Animation[]>([]);
  const [present, safeToRemove] = usePresence();
  const { x, y, width, height } = box;

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const next = { x, y, width, height };
    const before = shown.current;
    shown.current = next;
    if (before && before.x === x && before.y === y && before.width === width && before.height === height) return;
    // Where it shows now, read before it changes (mid-glide, that's the glide's own value).
    const now = before ? new DOMMatrixReadOnly(getComputedStyle(element).transform) : null;
    move.current?.cancel();
    element.style.transform = placed(next);
    if (reduce) return;
    if (!before || !now) {
      element.animate({ opacity: [0, 1] }, { duration: 280, delay, easing: EASE_OUT, fill: "backwards" });
      move.current = element.animate({ transform: [shrunk(next), placed(next)] }, { duration: 360, delay, easing: EASE_OUT, fill: "backwards" });
      return;
    }
    const from = `translate(${now.e}px, ${now.f}px) scale(${(now.a * before.width) / width}, ${(now.d * before.height) / height})`;
    move.current = element.animate({ transform: [from, placed(next)] }, { duration: STAGE_GLIDE_MS, easing: STAGE_GLIDE_EASE });
  }, [x, y, width, height, delay, reduce]);

  // Leaving, it fades where it was; back before it's gone, it comes back from there.
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (present) {
      if (!leaving.current.length) return;
      const opacity = getComputedStyle(element).opacity;
      for (const one of leaving.current) one.cancel();
      leaving.current = [];
      element.animate({ opacity: [opacity, "1"] }, { duration: 200, easing: EASE_OUT });
      return;
    }
    if (reduce || !shown.current) return void safeToRemove?.();
    const now = getComputedStyle(element);
    const at = new DOMMatrixReadOnly(now.transform);
    move.current?.cancel();
    const options = { duration: 200, easing: EASE_IN, fill: "forwards" } as const;
    const fade = element.animate({ opacity: [now.opacity, "0"] }, options);
    leaving.current = [fade, element.animate({ transform: [`translate(${at.e}px, ${at.f}px) scale(${at.a}, ${at.d})`, shrunk(shown.current)] }, options)];
    fade.onfinish = () => safeToRemove?.();
    return () => {
      fade.onfinish = null;
    };
  }, [present, reduce, safeToRemove]);

  return (
    <div ref={ref} className="absolute left-0 top-0 origin-top-left" style={{ width, height }}>
      {children}
    </div>
  );
}

/**
 * What sits over the stage (reactions, notes, hints), as wide as the part of the stage you can
 * see. When a panel opens or closes it takes its new width at once, and what's centred in it
 * slides from the old middle to the new one (by transform, so nothing is laid out per frame).
 */
function OverStage({ width, rtl, reduce, children }: { width: number; rtl: boolean; reduce: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const was = useRef(width);
  useLayoutEffect(() => {
    const element = ref.current;
    const before = was.current;
    was.current = width;
    if (!element || reduce || !before || !width || before === width) return;
    const shift = ((before - width) / 2) * (rtl ? -1 : 1);
    element.animate({ transform: [`translateX(${shift}px)`, "translateX(0px)"] }, { duration: STAGE_GLIDE_MS, easing: STAGE_GLIDE_EASE });
  }, [width, rtl, reduce]);
  return (
    <div ref={ref} className="pointer-events-none absolute inset-y-0 start-0" style={{ width: width || undefined }}>
      {children}
    </div>
  );
}

/**
 * Inside a meeting (docs/calls.md), as the meeting is: the call's state
 * comes in (MeetingStage gives it from the call), and what you do goes out.
 *
 * With nothing shared, everyone sits in an even grid; a few people sit at a
 * comfortable size in the middle rather than filling the page, and past
 * what the grid holds its last card is "+n more", which opens the people. A
 * shared screen takes the stage on its own, with a column beside it (a
 * strip under it on a phone): other screens shared, small, each a press from
 * being the big one, then people. Only the cards on screen are ever received
 * (meetingStage chooses them), and yours never is.
 *
 * Every card has one box (stageLayout) and glides to its next one: someone
 * joining, a screen starting, a panel (the people, or the meeting's chat)
 * opening beside the stage, the grid making room with fewer cards rather than
 * sharper ones. Cards that come fade in where they'll be, and ones that go
 * fade where they were. Reactions float up over it all.
 *
 * Under the stage, one bar: the time and the meeting on the left, the
 * controls in the middle, the people in it on the right.
 */
export function MeetingStageView({
  meeting,
  title,
  selfId,
  peers,
  stage,
  self,
  canShareScreen,
  panel: shownPanel,
  onPanel,
  actions,
  people,
  chat,
  notes,
  hints,
}: {
  meeting: MeetingInfo;
  title: string;
  selfId?: string;
  peers: ReadonlyMap<string, StagePeer>;
  stage: Stage;
  /** Your own side: your camera, and what you have on. */
  self: { stream: MediaStream | null; mic: boolean; camera: boolean; speaker: boolean; sharing: boolean; mirror: boolean };
  canShareScreen: boolean;
  /** The panel open, when the caller keeps it; otherwise the stage does. */
  panel?: MeetingPanel;
  onPanel?: (panel: MeetingPanel) => void;
  actions: {
    mic: (on: boolean) => void;
    camera: (on: boolean) => void;
    speaker: (on: boolean) => void;
    screen: (on: boolean) => void;
    leave: () => void;
    pickScreen: (id: string) => void;
    /** Fewer grid cards (a panel beside it), or as many as fit (undefined). */
    gridMost: (most: number | undefined) => void;
    react: (emoji: MeetingReaction) => void;
    /** The meeting's own board, when it has one. */
    openBoard?: () => void;
  };
  people: (close: () => void) => ReactNode;
  chat: (close: () => void) => ReactNode;
  /** Over the top of the stage: the meeting link, video paused. */
  notes?: ReactNode;
  /** Over its foot: your mic muted while you talk, your camera rested, someone on the board. */
  hints?: ReactNode;
}) {
  const t = useTranslations("meetings");
  const tRoom = useTranslations("room");
  const tControls = useTranslations("controls");
  const rtl = RTL.has(useLocale());
  const reduce = useReducedMotion();
  const { unread } = useMeetingChat();
  const { gridMost } = actions;
  const [ownPanel, setOwnPanel] = useState<MeetingPanel>(null);
  const panel = shownPanel !== undefined ? shownPanel : ownPanel;
  const [reacting, setReacting] = useState(false);
  // The whole stage, measured once: the cards' boxes are worked out from where things will be, not from a
  // panel half open, so everything moves once, together.
  const [layerRef, full] = useBox<HTMLDivElement>();
  const narrow = full.width > 0 && full.width < NARROW;
  const roomBeside = full.width >= ROOM_BESIDE;
  const beside = !!panel && roomBeside;
  const setPanel = (next: MeetingPanel) => {
    // The grid's new size goes with the panel, in the same update: the cards go straight to their places
    // rather than setting off for one layout and turning for another a moment later.
    gridMost(next && roomBeside ? GRID_BESIDE_PANEL : undefined);
    if (onPanel) onPanel(next);
    else setOwnPanel(next);
  };
  const toggle = (which: "people" | "chat") => setPanel(panel === which ? null : which);
  const area = { width: Math.max(0, full.width - (beside ? PANEL : 0)), height: full.height };
  const glide = reduce ? { duration: 0 } : SPRING_STAGE;

  // A panel beside the grid: fewer cards, each as sharp as before. A panel over the stage changes nothing under it.
  // (Set with the panel itself, in setPanel; this keeps it right when the window changes size.)
  useEffect(() => {
    gridMost(beside ? GRID_BESIDE_PANEL : undefined);
  }, [beside, gridMost]);

  // The first cards come in one after another, the way the meeting arrives; after that, as they come.
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    if (!full.width) return;
    const timer = setTimeout(() => setEntered(true), 600);
    return () => clearTimeout(timer);
  }, [full.width]);

  // Shared screens' shapes, as their video says: the big card takes its screen's shape.
  const [shapes, setShapes] = useState<Record<string, number>>({});
  const shapeOf = (id: string) => (width: number, height: number) => {
    const aspect = Math.round((width / height) * 100) / 100;
    setShapes((now) => (now[id] === aspect ? now : { ...now, [id]: aspect }));
  };

  const member = new Map(meeting.members.map((one) => [one.id, one]));
  const me = selfId ? member.get(selfId) : undefined;
  const alone = !stage.focus;
  const featured = stage.focus?.kind === "screen" ? stage.focus.id : null;
  const board = actions.openBoard;

  // Someone's card: their camera when it's on and received, else their picture.
  const person = (one: MeetingPerson) =>
    function personCard(compact: boolean) {
    const peer = peers.get(one.id);
    const received = stage.videos.some((video) => video.userId === one.id && video.kind === "camera");
    return (
      <MeetingTile
        id={one.id}
        name={one.name}
        face={one.face}
        video={received && peer?.cameraOn ? peer.camera : null}
        speaking={one.speaking}
        micOff={!!peer && !peer.mic}
        connecting={peer?.mic && !peer.audio ? tRoom("connecting") : undefined}
        compact={compact}
        className="size-full"
      />
    );
  };

  // Your own card, from your own camera: nothing to receive.
  const mine = (caption?: string) =>
    function myCard(compact: boolean) {
      if (!me) return null;
      return (
      <MeetingTile
        id={me.id}
        name={me.name}
        label={t("you")}
        face={me.face}
        video={self.camera ? self.stream : null}
        speaking={me.speaking}
        micOff={!self.mic}
        mirror={self.mirror}
        compact={compact}
        caption={caption}
        className="size-full"
      />
      );
    };

  // "+n more": the people not on the stage, a few of their pictures, and the way to see them all.
  const moreCard = (count: number, shown: ReadonlySet<string>) =>
    function moreCard(compact: boolean) {
    const rest = meeting.members.filter((one) => one.id !== selfId && !shown.has(one.id));
    return (
      <button
        type="button"
        onClick={() => setPanel("people")}
        aria-label={t("showPeople")}
        style={{ background: TILE_SURFACE }}
        className={cn(
          "squircle flex size-full cursor-pointer flex-col items-center justify-center text-foreground/80 outline-none ring-1 ring-inset ring-foreground/[0.05] transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60",
          compact ? "gap-2 rounded-[16px]" : "gap-3 rounded-[22px]",
        )}
      >
        <AvatarStack people={rest} size={compact ? 26 : 40} max={3} ring={TILE_SURFACE} />
        <span className={cn("font-medium tabular-nums", compact ? "text-[12.5px]" : "text-[14px]")}>{t("morePeople", { count })}</span>
      </button>
    );
  };

  // A shared screen: big, or small in the column, where a press makes it the big one.
  const screenCard = (id: string, small: boolean) =>
    function screenCard(compact: boolean) {
    const name = t("screenOf", { name: member.get(id)?.name ?? "" });
    const tile = (
      <MeetingTile
        id={`${id}-screen`}
        name={name}
        video={peers.get(id)?.screenStream ?? null}
        speaking={false}
        micOff={false}
        screen
        compact={compact}
        caption={tRoom("connecting")}
        onVideoSize={shapeOf(id)}
        className="size-full"
      />
    );
    if (!small) return tile;
    return (
      <div className="group/pick relative size-full">
        {tile}
        <button
          type="button"
          onClick={() => actions.pickScreen(id)}
          aria-label={t("showScreen", { name: member.get(id)?.name ?? "" })}
          title={t("showScreen", { name: member.get(id)?.name ?? "" })}
          className="squircle absolute inset-0 cursor-pointer rounded-[16px] outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
        >
          <span className="squircle absolute end-2 top-2 flex size-6 items-center justify-center rounded-[8px] bg-black/45 text-white opacity-0 backdrop-blur-md transition-opacity duration-150 group-hover/pick:opacity-100 group-focus-visible/pick:opacity-100 [@media(hover:none)]:opacity-100 [&_svg]:size-3.5">
            <Maximize2 />
          </span>
        </button>
      </div>
    );
  };

  const known = (ids: readonly string[]) =>
    ids.flatMap((id) => {
      const one = member.get(id);
      return one ? [one] : [];
    });

  // Every card on the stage and its box.
  const cards: Card[] = [];
  if (full.width > 0) {
    if (featured) {
      // The screen big; beside it the other screens, the people who spoke last, you, then "n more".
      const others = known(stage.side);
      const column = [
        ...stage.screens.map((id) => ({ key: `screen:${id}`, node: screenCard(id, true) })),
        ...others.map((one) => ({ key: one.id, node: person(one) })),
        ...(me ? [{ key: "me", node: mine() }] : []),
        ...(stage.more ? [{ key: "more", node: moreCard(stage.more, new Set(stage.side)) }] : []),
      ];
      const { big, column: boxes } = featuredLayout(area, column.length, narrow, shapes[featured]);
      cards.push({ key: `screen:${featured}`, box: big, node: screenCard(featured, false) });
      column.forEach((card, index) => cards.push({ ...card, box: boxes[index] }));
    } else {
      // The grid: the others as they took their places, you, and "+n more" last. Alone, you, waiting.
      const others = alone ? [] : known(stage.grid ?? []);
      const grid = [
        ...others.map((one) => ({ key: one.id, node: person(one) })),
        ...(me ? [{ key: "me", node: mine(alone ? t("aloneShort") : undefined) }] : []),
        ...(stage.more ? [{ key: "more", node: moreCard(stage.more, new Set(stage.grid ?? [])) }] : []),
      ];
      const boxes = gridLayout(area, grid.length, narrow);
      grid.forEach((card, index) => cards.push({ ...card, box: boxes[index] }));
    }
  }
  // Boxes are worked out left to right; right to left, the stage is their mirror (the panel opens on the left).
  const place = (box: Box) => ({ x: rtl ? full.width - box.x - box.width : box.x, y: box.y, width: box.width, height: box.height });

  const panelView = panel === "people" ? people(() => setPanel(null)) : panel === "chat" ? chat(() => setPanel(null)) : null;
  // Reactions, notes and hints sit on what you can see of the stage: beside a panel, or, with one over the
  // stage, in the part it leaves (so "You're sharing your screen" and its Stop are never under the chat).
  const uncovered = full.width - PANEL;
  const stageArea = { width: panel && !beside && uncovered >= 280 ? uncovered : area.width || full.width };

  return (
    <div className="absolute inset-0 z-[60] flex flex-col bg-background">
      {/* On a phone the bar has no room for which meeting and how long, so they sit above. */}
      <p className="flex items-center gap-2 px-4 pt-3 text-[13px] sm:hidden">
        <span className="font-medium tabular-nums text-foreground"><Clock since={meeting.startedAt} /></span>
        <span className="h-3.5 w-px bg-border" aria-hidden />
        <span className="truncate text-muted-foreground">{title}</span>
      </p>

      <div className="relative min-h-0 flex-1">
        <div ref={layerRef} className="absolute inset-x-3 bottom-0 top-3 overflow-hidden sm:inset-x-5 sm:top-5">
          <AnimatePresence initial>
            {cards.map((card, index) => (
              // Placed from the left in both directions: `place` already mirrors the boxes right to left.
              <StageCard key={card.key} box={place(card.box)} delay={entered ? 60 : index * 45} reduce={!!reduce}>
                {card.node(card.box.width < 300)}
              </StageCard>
            ))}
          </AnimatePresence>

          {/* Over the stage, sized to it (not under a panel beside it): reactions, notes, hints. */}
          <OverStage width={stageArea.width} rtl={rtl} reduce={!!reduce}>
            <FloatingReactions meeting={meeting} selfId={selfId} />
            <div className="pointer-events-auto absolute inset-x-0 top-0 z-10 mx-auto flex w-fit max-w-[calc(100%-1.5rem)] flex-col items-center gap-2">
              {/* Your own screen isn't drawn on your stage: said here, with the way to stop. */}
              <AnimatePresence>
                {self.sharing && (
                  <motion.p
                    key="sharing"
                    initial={{ opacity: 0, transform: "translateY(-6px)" }}
                    animate={{ opacity: 1, transform: "translateY(0px)" }}
                    exit={{ opacity: 0, transform: "translateY(-6px)" }}
                    transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
                    className={cn(dock, "squircle flex h-10 items-center gap-2.5 rounded-[14px] ps-3.5 pe-1.5 text-[13px] text-foreground")}
                  >
                    <MonitorUp className="size-4 text-muted-foreground" aria-hidden />
                    {t("sharingYourScreen")}
                    <button
                      type="button"
                      onClick={() => actions.screen(false)}
                      className="squircle h-7 cursor-pointer rounded-[10px] bg-muted px-2.5 text-[12.5px] font-medium hover:bg-foreground/[0.09]"
                    >
                      {tControls("stopSharing")}
                    </button>
                  </motion.p>
                )}
              </AnimatePresence>
              {notes}
            </div>
            <div className="pointer-events-auto absolute inset-x-0 bottom-2 z-10 mx-auto flex w-fit max-w-[calc(100%-1.5rem)] flex-col items-center gap-2">{hints}</div>
          </OverStage>

          {/* A panel beside the stage: it slides in from the edge as the cards make room. */}
          <AnimatePresence initial={false}>
            {panelView && roomBeside && (
              <motion.div
                key="beside"
                initial={{ transform: `translateX(${rtl ? -PANEL : PANEL}px)` }}
                animate={{ transform: "translateX(0px)" }}
                exit={{ transform: `translateX(${rtl ? -PANEL : PANEL}px)` }}
                transition={glide}
                className="absolute inset-y-0 end-0 w-[340px]"
              >
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={panel}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: reduce ? 0 : 0.14 }}
                    className="h-full"
                  >
                    {panelView}
                  </motion.div>
                </AnimatePresence>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Short of room beside the stage, a panel covers it. */}
        <AnimatePresence initial={false}>
          {panelView && !roomBeside && (
            <motion.div
              key="over"
              initial={{ opacity: 0, transform: "translateY(16px)" }}
              animate={{ opacity: 1, transform: "translateY(0px)" }}
              exit={{ opacity: 0, transform: "translateY(16px)" }}
              transition={glide}
              className="absolute inset-y-3 end-3 z-30 w-[min(400px,calc(100%-1.5rem))] rounded-[24px] shadow-float sm:inset-y-5 sm:end-5"
            >
              {panelView}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <footer className="relative flex items-center justify-center gap-3 px-3 pb-[max(env(safe-area-inset-bottom),1rem)] pt-4 sm:px-5">
        <p className="absolute start-5 hidden max-w-[calc(50%-17rem)] items-center gap-3 text-[14px] lg:flex">
          <span className="font-medium tabular-nums text-foreground"><Clock since={meeting.startedAt} /></span>
          <span className="h-4 w-px shrink-0 bg-border" aria-hidden />
          <span className="truncate text-muted-foreground">{title}</span>
        </p>

        <div className={cn(dock, "squircle relative flex max-w-full items-center gap-1.5 overflow-x-auto rounded-[22px] p-1.5 [scrollbar-width:none] max-sm:gap-1")}>
          <Key
            label={self.mic ? tControls("muteMic") : tControls("unmuteMic")}
            tone={self.mic ? "soft" : "off"}
            pressed={!self.mic}
            onClick={() => actions.mic(!self.mic)}
          >
            {self.mic ? <Mic /> : <MicOff />}
          </Key>
          {/* The camera off is the ordinary state, drawn like the rest; on, it lights up. */}
          <Key
            label={self.camera ? tControls("cameraOff") : tControls("cameraOn")}
            tone={self.camera ? "lit" : "soft"}
            pressed={self.camera}
            onClick={() => actions.camera(!self.camera)}
          >
            {self.camera ? <Video /> : <VideoOff />}
          </Key>
          {canShareScreen && (
            <Key
              label={self.sharing ? tControls("stopSharing") : tControls("shareScreen")}
              tone={self.sharing ? "lit" : "soft"}
              pressed={self.sharing}
              onClick={() => actions.screen(!self.sharing)}
              className="max-sm:hidden"
            >
              {self.sharing ? <MonitorX /> : <MonitorUp />}
            </Key>
          )}
          {/* The meeting's own board, opened over the stage with the meeting beside it (board/CallAside). */}
          {board && (
            <Key label={tControls("openBoard")} onClick={board} className="max-sm:hidden">
              <Whiteboard />
            </Key>
          )}
          <Key label={t("react")} tone={reacting ? "lit" : "soft"} pressed={reacting} onClick={() => setReacting((open) => !open)} data-reaction-toggle>
            <Smile />
          </Key>
          {/* Your speakers off: said here, with the way back. On, there's nothing to say and no key for it. */}
          {!self.speaker && (
            <Key label={tControls("unmuteSpeaker")} tone="off" pressed onClick={() => actions.speaker(true)}>
              <HeadphoneOff />
            </Key>
          )}
          {/* On a phone and a small window, the chat and the people sit in the bar; on a computer, at its end. */}
          <Key
            label={unread ? t("chatUnread", { count: unread }) : t("chat")}
            tone={panel === "chat" ? "lit" : "soft"}
            pressed={panel === "chat"}
            badge={panel === "chat" ? 0 : unread}
            onClick={() => toggle("chat")}
            className="lg:hidden"
          >
            <MessageSquare />
          </Key>
          <Key
            label={alone ? t("invite") : t("inMeeting")}
            tone={panel === "people" ? "lit" : "soft"}
            pressed={panel === "people"}
            onClick={() => toggle("people")}
            className="lg:hidden"
          >
            {alone ? <UserPlus /> : <Users />}
          </Key>
          <span className="mx-0.5 h-6 w-px shrink-0 bg-border max-sm:hidden" aria-hidden />
          <button
            type="button"
            onClick={actions.leave}
            aria-label={t("leave")}
            title={t("leave")}
            className="squircle flex h-11 shrink-0 cursor-pointer items-center gap-2 rounded-[16px] bg-destructive px-4 text-[14px] font-medium text-white outline-none transition-[background-color,transform] hover:bg-destructive/90 focus-visible:ring-2 focus-visible:ring-destructive/50 active:scale-[0.97] max-sm:px-3.5 [&_svg]:size-[18px]"
          >
            <PhoneOff />
            <span className="max-sm:hidden">{t("leave")}</span>
          </button>
        </div>
        <ReactionPicker open={reacting} onClose={() => setReacting(false)} onReact={actions.react} anchorClassName="start-1/2 -translate-x-1/2 rtl:translate-x-1/2" />

        {/* The meeting's chat, and who's here with the one way to ask more in (alone, it says so): its panels. */}
        <div className={cn(dock, "squircle absolute end-5 hidden items-center gap-1.5 rounded-[22px] p-1.5 lg:flex")}>
          <Key
            label={unread ? t("chatUnread", { count: unread }) : t("chat")}
            tone={panel === "chat" ? "lit" : "soft"}
            pressed={panel === "chat"}
            badge={panel === "chat" ? 0 : unread}
            onClick={() => toggle("chat")}
          >
            <MessageSquare />
          </Key>
          <button
            type="button"
            onClick={() => toggle("people")}
            aria-pressed={panel === "people"}
            aria-label={alone ? t("invite") : t("inMeeting")}
            title={alone ? t("invite") : t("inMeeting")}
            className={cn(
              "squircle flex h-11 cursor-pointer items-center rounded-[16px] text-[14px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60",
              alone ? "gap-2 pe-4 ps-3.5" : "gap-2.5 pe-3.5 ps-2",
              panel === "people" ? "bg-foreground text-background" : "bg-muted text-foreground hover:bg-foreground/[0.09]",
            )}
          >
            {alone ? (
              <>
                <UserPlus className="size-[18px]" />
                {t("invite")}
              </>
            ) : (
              <>
                <AvatarStack people={meeting.members} size={28} max={3} ring={panel === "people" ? "var(--ui-foreground)" : "var(--ui-muted)"} />
                <span className="tabular-nums">{meeting.members.length}</span>
              </>
            )}
          </button>
        </div>
      </footer>
    </div>
  );
}

/** The stage for the meeting you're in, from the call itself (CallManager). */
export function MeetingStage({ meeting, office }: { meeting: MeetingInfo; office: string }) {
  const { user } = useAuth();
  const { mirrorVideo } = usePrefs();
  const { meetingPeers, stage, localStream, micEnabled, cameraEnabled, speakerEnabled, screenStream } = useCall();
  const nameOf = useMeetingName();
  const peers = useMemo(() => new Map(meetingPeers.map((peer) => [peer.id, peer])), [meetingPeers]);
  const board = boards.forCall({ meeting: meeting.id, peers: [] });
  // The meeting's board open over the stage: its own column has the chat, and the stage's is out of sight.
  const boardOpen = useSyncExternalStore(boards.subscribe, () => !!board && boards.getSnapshot().open === board, () => false);

  // The stage wants its cards' video; leaving it, the floor's card wants one small.
  useEffect(() => callManager.lookAtStage(), []);
  useEffect(() => () => callManager.setGridMost(undefined), []);

  const actions = useMemo(
    () => ({
      mic: (on: boolean) => callManager.setMic(on),
      camera: (on: boolean) => callManager.setCamera(on),
      speaker: (on: boolean) => callManager.setSpeaker(on),
      screen: (on: boolean) => callManager.setScreen(on),
      leave: () => callManager.leaveMeeting(),
      pickScreen: (id: string) => callManager.pickScreen(id),
      gridMost: (most: number | undefined) => callManager.setGridMost(most),
      react: (emoji: MeetingReaction) => callManager.react(emoji),
      openBoard: board ? () => boards.open(board) : undefined,
    }),
    [board],
  );

  return (
    <MeetingStageView
      meeting={meeting}
      title={nameOf(meeting, office)}
      selfId={user?.id}
      peers={peers}
      stage={stage}
      self={{ stream: localStream, mic: micEnabled, camera: cameraEnabled, speaker: speakerEnabled, sharing: !!screenStream, mirror: mirrorVideo }}
      canShareScreen={typeof navigator !== "undefined" && !!navigator.mediaDevices?.getDisplayMedia}
      actions={actions}
      people={(close) => <MeetingPeople meeting={meeting} onClose={close} className="h-full" />}
      chat={(close) => (
        <MeetingChat meeting={meeting} selfId={user?.id} onSay={(text) => callManager.say(text)} onClose={close} covered={boardOpen} className="h-full" />
      )}
      notes={
        <>
          <MeetingLinkNote />
          <VideoPausedNote compact />
        </>
      }
      hints={
        <>
          <MicMutedHint />
          <CameraRested />
          {/* Someone else has the meeting's board open: their faces, and Join (it goes once you're on it too). */}
          <BoardPill />
        </>
      }
    />
  );
}
