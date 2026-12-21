"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { dmChannelId } from "shared-protocol/chat";
import { ArrowLeft, Check, ChevronDown, Coffee, Dismiss, ExpandDiagonal, Hand, Search } from "web-shared/components/ui/icons";
import { track } from "web-shared/lib/analytics";
import { cn } from "web-shared/lib/utils";
import { Avatar } from "@/components/character/Avatar";
import { IconButton } from "@/components/ui/IconButton";
import { Chip } from "@/components/ui/Empty";
import { useAuth } from "@/contexts/AuthContext";
import { AgentMark, CLIENT_NAMES, isClientMark } from "@/lib/agentClients";
import { chat } from "@/lib/ChatSocket";
import { useFloor } from "@/lib/floor";
import { closeFloorChat, openFloorChat, takeFloorChatWaiting, useFloorChat } from "@/lib/floorChat";
import { useRouter } from "@/lib/i18n/navigation";
import { NoteGlyph } from "@/lib/noteIcons";
import { usePerson } from "@/lib/people";
import { hoursAhead, timeIn } from "@/lib/timeZone";
import { useChat } from "@/lib/useChat";
import { useWide } from "@/lib/hooks/use-wide";
import { usePlace } from "../place";
import { ConversationIntro } from "./Conversation";
import { ConversationPane } from "./ConversationPane";
import { KEY, PersonKeys } from "./PersonKeys";

/** The window's corner: a squircle, so a few px rounder than a round corner would be. */
const RADIUS = 28;
/** Its height with a conversation in it, at most. */
const FULL = 560;
/** Its height while it's only the start of a conversation. */
const START = 440;
/** How it grows once something's been said: a short ease, no spring tail. */
const MORPH = { duration: 0.24, ease: [0.2, 0, 0, 1] } as const;
/**
 * How it comes and goes: a short rise from its corner. Only opacity and a whole transform, so the
 * browser runs it off the main thread, smooth even while the floor draws and the conversation mounts.
 */
const SHOWN = { opacity: 1, transform: "translateY(0px) scale(1)" };
const ENTER = { opacity: 0, transform: "translateY(8px) scale(0.98)" };
const LEAVE = { opacity: 0, transform: "translateY(4px) scale(0.99)" };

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
          key="floor-chat"
          initial={reduce ? { opacity: 0 } : ENTER}
          animate={{ ...(reduce ? { opacity: 1 } : SHOWN), transition: { duration: reduce ? 0.12 : 0.2, ease: [0.2, 0, 0, 1] } }}
          exit={{ ...(reduce ? { opacity: 0 } : LEAVE), transition: { duration: reduce ? 0.1 : 0.12, ease: [0.4, 0, 1, 1] } }}
          style={{ borderRadius: RADIUS, transformOrigin: "bottom right" }}
          // Solid, so nothing behind it needs blurring as the floor moves; contained, so its growing
          // lays out only itself.
          className={cn(
            "squircle pointer-events-auto absolute bottom-2 end-2 start-2 z-[45] overflow-hidden border border-border bg-card shadow-float [contain:layout_paint] [--face-ring:var(--ui-card)]",
            "sm:bottom-4 sm:end-4 sm:start-auto sm:w-[25rem]",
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
  const tRoom = useTranslations("room");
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

  // Read here, as in Chat: it's marked read and its history comes.
  useEffect(() => {
    chat.watch(open);
    return () => chat.watch(null);
  }, [open, state.ready]);
  useEffect(() => {
    if (state.ready) chat.warm(open);
  }, [state.ready, open]);

  // Nothing said between you yet, as far as anything here knows: the start of it, with ways to begin.
  const said =
    !!state.history[open]?.length || !!state.pending[open]?.length || !!state.channels.find((one) => one.id === open)?.lastAt || !!state.more[open];

  // Under their name, only what's worth saying: their note, that they're busy, away, on a call or not
  // in; otherwise their time, when it isn't yours; otherwise that they're here.
  const profile = usePerson(id);
  const zone = profile?.timeZone;
  const time = zone && hoursAhead(zone) !== 0 ? timeIn(zone, locale) : null;
  // An agent: the app it runs in. What it's doing is in the panel over the conversation.
  const agent = person?.agent;
  const how: ReactNode = agent ? (
    <>
      <AgentMark client={agent.client} label={tShell("agent")} />
      <span className="truncate">{isClientMark(agent.client) ? CLIENT_NAMES[agent.client] : tShell("agent")}</span>
    </>
  ) : !onFloor ? (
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
  ) : (
    <span className="truncate">{tStatus("available.label")}</span>
  );

  // The window's height: shorter while it's only the start of a conversation, then as tall as there's room for.
  const [room, setRoom] = useState(0);
  // A reply's quote pressed for a message further back than what's loaded: fetched, then brought into view.
  const [target, setTarget] = useState<{ channel: string; seq: number } | null>(null);
  useEffect(() => {
    if (target && state.ready) chat.reach(target.channel, target.seq);
  }, [target, state.ready]);
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const floor = frame.current?.parentElement?.parentElement;
    if (!floor) return;
    const measure = () => setRoom(floor.clientHeight - 80);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(floor);
    return () => watch.disconnect();
  }, []);
  // Pressing their name turns the window into everyone you could write to; choosing someone turns it back.
  const [picking, setPickingState] = useState(false);
  const [query, setQuery] = useState("");
  const list = usePeopleToWrite(me, query);
  const setPicking = (next: boolean) => {
    setPickingState(next);
    setQuery("");
  };
  const choose = (person: string) => {
    setPicking(false);
    if (person === id) return;
    track("floor_chat_switched");
    openFloorChat(person);
  };
  const height = room ? Math.min(said || picking ? FULL : START, room) : undefined;
  const fade = reduce ? { duration: 0 } : { duration: 0.14, ease: [0.25, 0.1, 0.25, 1] as const };

  return (
    <motion.div
      ref={frame}
      initial={false}
      animate={{ height: height ?? START }}
      transition={reduce ? { duration: 0 } : MORPH}
      className="relative flex max-h-[calc(var(--app-height)-6rem)] flex-col"
    >
      {/* Who it's with, pressed to write to someone else instead; their keys and the window's on the right.
          While choosing, the same row is the search over everyone. */}
      <header className="flex h-16 shrink-0 items-center gap-2 border-b border-border pe-3 ps-2.5">
        {picking ? (
          <>
            <IconButton label={tRoom("ended.back")} size="sm" className={KEY} onClick={() => setPicking(false)} icon={<ArrowLeft className="rtl:-scale-x-100" />} />
            <label className="flex h-9 min-w-0 flex-1 items-center gap-2 text-muted-foreground">
              <Search className="size-4 shrink-0" />
              <input
                autoFocus
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.stopPropagation();
                    setPicking(false);
                  }
                  if (event.key === "Enter" && list.first) choose(list.first);
                }}
                placeholder={t("findPerson")}
                aria-label={t("switchPerson")}
                className="min-w-0 flex-1 bg-transparent text-[14px] text-foreground outline-none placeholder:text-muted-foreground"
              />
            </label>
            <IconButton label={t("closeWindow")} size="sm" className={KEY} onClick={closeFloorChat} icon={<Dismiss />} />
          </>
        ) : (
          <>
            <Who id={id} name={name} how={how} presence={onFloor?.status ?? null} onPress={() => setPicking(true)} />
            <div className="flex shrink-0 items-center gap-1">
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
          </>
        )}
      </header>

      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={picking ? "people" : open}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: fade }}
          exit={{ opacity: 0, transition: fade }}
          className="flex min-h-0 flex-1 flex-col"
        >
          {picking ? (
            <People current={id} list={list} onChoose={choose} />
          ) : (
            <ConversationPane
              open={open}
              title={name}
              compact
              intro={(empty) => (
                <div className="pt-2">
                  <ConversationIntro
                    mark={<Avatar id={id} size={56} />}
                    title={name}
                    body={place.kind === "lobby" ? t("lobbyDmIntro") : t("dmIntro", { name })}
                    actions={
                      empty && (
                        <>
                          <Chip solid icon={<Hand />} onClick={() => chat.say(open, t("starterHi", { name: firstName(name) }))}>
                            {t("sayHi")}
                          </Chip>
                          <Chip icon={<Coffee />} onClick={() => chat.say(open, t("starterMinute"))}>
                            {t("askMinute")}
                          </Chip>
                        </>
                      )
                    }
                  />
                </div>
              )}
              target={target?.channel === open ? String(target.seq) : null}
              onTarget={(seq) => setTarget({ channel: open, seq })}
            />
          )}
        </motion.div>
      </AnimatePresence>
    </motion.div>
  );
}

/** "Ana Lima" to "Ana": how you would start a message to someone. */
function firstName(name: string) {
  return name.trim().split(/\s+/)[0] ?? name;
}

/** Who the window is with, at its top left: pressed, the window turns into everyone you could write to. */
function Who({ id, name, how, presence, onPress }: { id: string; name: string; how: ReactNode; presence: string | null; onPress: () => void }) {
  const t = useTranslations("chat");
  return (
    <button
      type="button"
      aria-label={t("switchPerson")}
      onClick={onPress}
      className="squircle group flex h-12 min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-[16px] px-1.5 text-start outline-none transition-colors hover:bg-foreground/[0.05] focus-visible:bg-foreground/[0.05]"
    >
      <Avatar id={id} size={34} presence={presence} />
      <span className="flex min-w-0 flex-col">
        <span className="flex min-w-0 items-center gap-1">
          <span className="truncate text-[14.5px] font-semibold leading-5 text-foreground">{name}</span>
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
        </span>
        <span className="flex min-w-0 items-center gap-1.5 text-[12px] leading-4 text-muted-foreground">{how}</span>
      </span>
    </button>
  );
}

/** How many of the people you've written to lately head the list. */
const RECENT = 5;

/**
 * Everyone you could write to, filling the window: the people you've written
 * to lately first, with what was last said, then everyone else with how they
 * are now, by name. The search in the header narrows it; Enter takes the first.
 */
function usePeopleToWrite(me: string, query: string) {
  const place = usePlace();
  const state = useChat();
  const people = useMemo(() => {
    const dms = new Map(state.channels.filter((one) => one.kind === "dm").map((one) => [one.id, one]));
    return place.people
      .filter((one) => one.id !== me)
      .map((person) => ({ person, summary: dms.get(dmChannelId(me, person.id)) }))
      .sort((a, b) => (b.summary?.lastAt ?? 0) - (a.summary?.lastAt ?? 0) || a.person.displayName.localeCompare(b.person.displayName));
  }, [place.people, state.channels, me]);
  const q = query.trim().toLowerCase();
  const matching = q ? people.filter(({ person }) => person.displayName.toLowerCase().includes(q)) : people;
  const recent = q ? [] : matching.filter(({ summary }) => summary?.lastAt).slice(0, RECENT);
  const rest = matching.filter((one) => !recent.includes(one));
  return { recent, rest, none: matching.length === 0, first: matching[0]?.person.id ?? null, searching: !!q };
}
type PeopleToWrite = ReturnType<typeof usePeopleToWrite>;

function People({ current, list, onChoose }: { current: string; list: PeopleToWrite; onChoose: (id: string) => void }) {
  const t = useTranslations("chat");
  const tStatus = useTranslations("status");
  const tShell = useTranslations("shell");
  const floor = useFloor();
  const { recent, rest } = list;

  const now = (id: string) => {
    const here = floor.find((one) => one.id === id);
    if (!here) return tShell("notOnFloor");
    if (here.note) return here.note.text;
    return tStatus(`${here.status as "busy"}.label`);
  };
  const row = ({ person, summary }: PeopleToWrite["rest"][number], said: boolean) => (
    <Row
      key={person.id}
      id={person.id}
      name={person.displayName}
      on={person.id === current}
      next={list.searching && person.id === list.first}
      presence={floor.find((one) => one.id === person.id)?.status ?? null}
      unread={summary?.unread ?? 0}
      line={said && summary?.lastBody ? summary.lastBody : now(person.id)}
      onChoose={onChoose}
    />
  );
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
      {recent.length > 0 && <Label>{t("recent")}</Label>}
      {recent.map((one) => row(one, true))}
      {recent.length > 0 && rest.length > 0 && <Label>{t("everyoneElse")}</Label>}
      {rest.map((one) => row(one, false))}
      {list.none && <p className="px-2.5 py-6 text-center text-[13px] text-muted-foreground">{t("noMatch")}</p>}
    </div>
  );
}

function Label({ children }: { children: ReactNode }) {
  return <p className="px-2.5 pb-1 pt-3 text-[12px] font-medium text-faint">{children}</p>;
}

function Row({ id, name, on, next, presence, unread, line, onChoose }: { id: string; name: string; on: boolean; next: boolean; presence: string | null; unread: number; line: string; onChoose: (id: string) => void }) {
  return (
    <button
      type="button"
      aria-current={on || undefined}
      onClick={() => onChoose(id)}
      className={cn(
        "squircle flex h-14 w-full cursor-pointer items-center gap-3 rounded-[14px] px-2.5 text-start outline-none transition-colors hover:bg-foreground/[0.05] focus-visible:bg-foreground/[0.05]",
        (on || next) && "bg-foreground/[0.05]",
      )}
    >
      <Avatar id={id} size={36} presence={presence} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={cn("truncate text-[13.5px] leading-[18px] text-foreground", unread > 0 ? "font-semibold" : "font-medium")}>{name}</span>
        <span className={cn("truncate text-[12.5px] leading-[17px]", unread > 0 ? "text-foreground" : "text-muted-foreground")}>{line}</span>
      </span>
      {unread > 0 ? (
        <span className="min-w-[18px] shrink-0 rounded-full bg-brand px-1.5 text-center text-[10.5px] font-semibold leading-[18px] text-brand-foreground tabular-nums">
          {unread > 99 ? "99+" : unread}
        </span>
      ) : (
        on && <Check className="size-4 shrink-0 text-muted-foreground" />
      )}
    </button>
  );
}
