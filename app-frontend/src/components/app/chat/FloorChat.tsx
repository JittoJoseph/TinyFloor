"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from "motion/react";
import { dmChannelId } from "shared-protocol/chat";
import { Dismiss, ExpandDiagonal } from "web-shared/components/ui/icons";
import { track } from "web-shared/lib/analytics";
import { cn } from "web-shared/lib/utils";
import { Avatar } from "@/components/character/Avatar";
import { IconButton } from "@/components/ui/IconButton";
import { surface } from "@/components/room/ui";
import { useAuth } from "@/contexts/AuthContext";
import { chat } from "@/lib/ChatSocket";
import { EASE_OUT } from "@/lib/ease";
import { useFloor } from "@/lib/floor";
import { closeFloorChat, openFloorChat, takeFloorChatWaiting, useFloorChat } from "@/lib/floorChat";
import { useRouter } from "@/lib/i18n/navigation";
import { NoteGlyph } from "@/lib/noteIcons";
import { usePerson } from "@/lib/people";
import { hoursAhead, timeIn } from "@/lib/timeZone";
import { useChat } from "@/lib/useChat";
import { useWide } from "@/lib/hooks/use-wide";
import { usePlace } from "../place";
import { ConversationPane } from "./ConversationPane";
import { KEY, PersonKeys } from "./PersonKeys";

/** The window's corner: a squircle, so a few px rounder than a round corner would be. */
const RADIUS = 28;
/** Its height with a conversation in it, at most. */
const FULL = 544;
/** How the name moves between the open card and the header. */
const MORPH = { type: "spring", stiffness: 420, damping: 38, mass: 0.9 } as const;

/**
 * A conversation with someone, in a small window in the floor's corner, opened
 * from beside them: everything Chat does (replies, reactions, emoji, files,
 * voice messages), without leaving the floor. Before anything is said it's
 * their card: who they are, large, with the box under it. Once there's a
 * message the card folds into the header, their name moving up into it, and
 * the conversation has the room. Along the top, always in the same place: a
 * wave and Talk while they're in the office and free, then opening it in Chat
 * and closing it. The floor keeps its keys: the box takes them only once
 * you're in it.
 */
export function FloorChat() {
  const id = useFloorChat();
  const reduce = useReducedMotion();
  const wide = useWide();
  const router = useRouter();
  const place = usePlace();
  const { user } = useAuth();
  const { me } = useChat();
  // Leaving the floor puts it away: Chat itself is where the conversation is then. Coming back from
  // a conversation in Chat made small, it opens here.
  const path = usePathname();
  const was = useRef(path);
  useEffect(() => {
    if (was.current !== path) closeFloorChat();
    was.current = path;
    const back = takeFloorChatWaiting();
    if (back) openFloorChat(back);
  }, [path]);
  // On a phone there's no room for a window beside the floor's keys: the conversation opens in Chat.
  useEffect(() => {
    if (!id || wide) return;
    closeFloorChat();
    router.push(place.paths.chat(dmChannelId(user?.id ?? me, id)));
  }, [id, wide, router, place.paths, user?.id, me]);
  return (
    <AnimatePresence>
      {id && wide && (
        <motion.section
          key={id}
          initial={reduce ? { opacity: 0 } : { opacity: 0, y: 16, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1, transition: { type: "spring", stiffness: 460, damping: 36, mass: 0.8 } }}
          exit={reduce ? { opacity: 0, transition: { duration: 0.1 } } : { opacity: 0, y: 10, scale: 0.97, transition: { duration: 0.16, ease: [0.4, 0, 1, 1] } }}
          style={{ borderRadius: RADIUS, transformOrigin: "bottom right" }}
          className={cn(
            surface,
            "squircle pointer-events-auto absolute bottom-2 end-2 start-2 z-[45] overflow-hidden bg-card",
            "sm:bottom-4 sm:end-4 sm:start-auto sm:w-[23.5rem]",
          )}
        >
          <Window id={id} />
        </motion.section>
      )}
    </AnimatePresence>
  );
}

function Window({ id }: { id: string }) {
  const t = useTranslations("chat");
  const tStatus = useTranslations("status");
  const tShell = useTranslations("shell");
  const locale = useLocale();
  const router = useRouter();
  const place = usePlace();
  const reduce = useReducedMotion();
  const { user } = useAuth();
  const state = useChat();
  const me = user?.id ?? state.me;
  const open = dmChannelId(me, id);
  const onFloor = useFloor().find((one) => one.id === id);
  const person = place.people.find((one) => one.id === id);
  const name = person?.displayName ?? onFloor?.name ?? "";
  const character = onFloor?.character ?? person?.character;

  // Read here, as in Chat: it's marked read and its history comes.
  useEffect(() => {
    chat.watch(open);
    return () => chat.watch(null);
  }, [open, state.ready]);
  useEffect(() => {
    if (state.ready) chat.warm(open);
  }, [state.ready, open]);

  // Nothing said between you yet, as far as anything here knows: their card, not a header.
  const said =
    !!state.history[open]?.length || !!state.pending[open]?.length || !!state.channels.find((one) => one.id === open)?.lastAt || !!state.more[open];

  // Under their name, only what's worth saying: their note, that they're busy, away, on a call or not
  // in; otherwise their time, when it isn't yours. Free in the office says itself, in the wave and Talk.
  const profile = usePerson(id);
  const zone = profile?.timeZone;
  const time = zone && hoursAhead(zone) !== 0 ? timeIn(zone, locale) : null;
  const how: ReactNode = !onFloor ? (
    <span className="truncate">{tShell("notOnFloor")}</span>
  ) : onFloor.note ? (
    <>
      <NoteGlyph icon={onFloor.note.icon} className="size-3.5 shrink-0" />
      <span className="truncate">{onFloor.note.text}</span>
    </>
  ) : onFloor.status !== "available" ? (
    <span className="truncate">{tStatus(`${onFloor.status as "busy"}.label`)}</span>
  ) : time ? (
    <span className="truncate">{tShell("localTime", { time })}</span>
  ) : null;
  // The header keeps clear of the keys over its end, however many there are.
  const keys = useRef<HTMLDivElement>(null);
  const [keysWidth, setKeysWidth] = useState(88);
  useEffect(() => {
    const element = keys.current;
    if (!element) return;
    const watch = new ResizeObserver(() => setKeysWidth(element.offsetWidth));
    watch.observe(element);
    return () => watch.disconnect();
  }, []);
  const morph = reduce ? { duration: 0 } : MORPH;
  const fade = { duration: reduce ? 0 : 0.18, ease: EASE_OUT };

  // As tall as the card while it's only that; once there's a conversation, the window's full height, growing into it.
  const [full, setFull] = useState(0);
  // A reply's quote pressed for a message further back than what's loaded: fetched, then brought into view.
  const [target, setTarget] = useState<{ channel: string; seq: number } | null>(null);
  useEffect(() => {
    if (target && state.ready) chat.reach(target.channel, target.seq);
  }, [target, state.ready]);
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const room = frame.current?.parentElement?.parentElement;
    if (!room) return;
    const measure = () => setFull(Math.min(FULL, room.clientHeight - 80));
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(room);
    return () => watch.disconnect();
  }, []);

  return (
    <LayoutGroup id={`floor-chat-${id}`}>
      <motion.div
        ref={frame}
        initial={false}
        animate={{ height: said && full ? full : "auto" }}
        transition={reduce ? { duration: 0 } : MORPH}
        className="relative flex max-h-[calc(var(--app-height)-6rem)] flex-col"
      >
        {/* Its keys, in the corner, over the card or beside the header: always in the same place. */}
        <div ref={keys} className="absolute end-3 top-3.5 z-10 flex items-center gap-1">
          <PersonKeys id={id} name={name} from="floor_chat" />
          <IconButton
            label={t("openInChat")}
            size="sm"
            className={KEY}
            onClick={() => {
              track("floor_chat_expanded");
              closeFloorChat();
              router.push(place.paths.chat(open));
            }}
            icon={<ExpandDiagonal />}
          />
          <IconButton label={t("closeWindow")} size="sm" className={KEY} onClick={closeFloorChat} icon={<Dismiss />} />
        </div>

        <AnimatePresence initial={false}>
          {said && (
            <motion.header
              key="who"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 60, opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={reduce ? { duration: 0 } : { height: MORPH, opacity: fade }}
              style={{ paddingInlineEnd: keysWidth + 20 }}
              className="relative flex shrink-0 items-center overflow-hidden ps-5"
            >
              <span className="flex min-w-0 flex-col">
                <motion.span layoutId="name" transition={morph} className="w-fit max-w-full truncate text-[15px] font-semibold leading-5 text-foreground">
                  {name}
                </motion.span>
                {how && <span className="flex min-w-0 items-center gap-1.5 text-[12.5px] leading-[18px] text-muted-foreground">{how}</span>}
              </span>
              <span aria-hidden className="absolute inset-x-0 bottom-0 h-px bg-border" />
            </motion.header>
          )}
        </AnimatePresence>

        <AnimatePresence initial={false}>
          {!said && (
            <motion.div
              key="card"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={reduce ? { duration: 0 } : { height: MORPH, opacity: fade }}
              className="shrink-0 overflow-hidden"
            >
              <div className="flex flex-col items-start px-5 pb-5 pt-5">
                <Avatar id={id} character={character} size={64} />
                <motion.h3 layoutId="name" transition={morph} className="mt-3.5 w-fit max-w-full truncate text-[19px] font-semibold leading-7 tracking-tight text-foreground">
                  {name}
                </motion.h3>
                {how && <p className="flex min-w-0 max-w-full items-center gap-1.5 text-[13px] leading-5 text-muted-foreground">{how}</p>}
                <p className="mt-3 text-[13px] leading-[1.55] text-muted-foreground">{place.kind === "lobby" ? t("lobbyDmIntro") : t("dmIntro", { name })}</p>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <ConversationPane
          open={open}
          title={name}
          compact
          intro={() => null}
          target={target?.channel === open ? String(target.seq) : null}
          onTarget={(seq) => setTarget({ channel: open, seq })}
        />
      </motion.div>
    </LayoutGroup>
  );
}
