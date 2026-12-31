"use client";

import { AgentMark } from "@/lib/agentClients";
import { Comet } from "@/components/agents/Comet";
import { plainMessage } from "shared-protocol/chatFormat";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  ArrowLeft,
  ChevronDown,
  Coffee,
  Footprints,
  Hand,
  Hash,
  ExternalLink,
  Lock,
  MapIcon,
  MessageSquare,
  MoreHorizontal,
  Plus,
  Search,
  ShrinkDiagonal,
  SquarePen,
  UserPlus,
} from "web-shared/components/ui/icons";
import { motion, useReducedMotion } from "motion/react";
import { useWindowDetail } from "web-shared/lib/window-title";
import { GENERAL_CHANNEL, cleanChannelName, dmChannelId, dmMembers, isDm, type ChannelSummary } from "shared-protocol/chat";
import { Link, useRouter } from "@/lib/i18n/navigation";
import { chat, type Found } from "@/lib/ChatSocket";
import { useChat } from "@/lib/useChat";
import { useAuth } from "@/contexts/AuthContext";
import { useFloor, useFloorStatus } from "@/lib/floor";
import { CommandPalette, type CommandItem } from "@/components/motion/command-palette";
import { type Presence } from "web-shared/components/ui/Face";
import { IconButton, Kbd } from "@/components/ui/IconButton";
import { Menu, MenuHeader, MenuItem } from "@/components/ui/Menu";
import { Chip } from "@/components/ui/Empty";
import { cn } from "web-shared/lib/utils";
import { track } from "web-shared/lib/analytics";
import { ShellView } from "./AppShell";
import { PresenceDock } from "./PresenceDock";
import { usePlace, useWalkTo, type PlacePerson } from "./place";
import { ConversationIntro } from "./chat/Conversation";
import { ConversationPane } from "./chat/ConversationPane";
import { KEY, PersonKeys } from "./chat/PersonKeys";
import { openFloorChatOnFloor } from "@/lib/floorChat";
import { focusComposer } from "./chat/Composer";
import { help, SUPPORT_CHANNEL } from "@/lib/help";
import { conversationToOpen, jumpTo, rememberConversation, takeJump } from "@/lib/chatMemory";
import { useWide } from "@/lib/hooks/use-wide";
import { hoursAhead, timeIn } from "@/lib/timeZone";
import { usePerson } from "@/lib/people";
import { SpotifyActivity } from "./SpotifyActivity";
import { Bone } from "./HomeSkeletons";
import { AvatarOf, FacesCount } from "@/components/character/Avatar";

/**
 * Chat: channels and direct messages, beside the floor. The same screen in an
 * office and in the lobby. Anyone can edit and unsend what they said. In the
 * lobby direct messages last only while both of you are there, and what only
 * an office can do (making channels, images) is all here and asks for an office.
 * The conversation with the TinyFloor team isn't here: it has its own panel.
 * Coming back to Chat opens the conversation you were last in, not #general.
 */
export function ChatView({ channel }: { channel?: string }) {
  const t = useTranslations("chat");
  const ts = useTranslations("shell");
  const router = useRouter();
  const place = usePlace();
  const lobby = place.kind === "lobby";
  const state = useChat();
  const { user } = useAuth();
  const floor = useFloorStatus();
  const [jump, setJump] = useState(false);

  // Chat from a bare address (an old link, or a phone turned wide) opens where you left it,
  // straight away rather than on #general first; the address catches up just after.
  // The rail's link already goes there. On a phone the bare address is the list.
  const wide = useWide();
  // Who you are is known from your session before the chat has connected, so a
  // direct message opened in that first moment still has both its people.
  const me = user?.id ?? state.me;
  const remembered = useMemo(
    () =>
      channel || !wide
        ? null
        : conversationToOpen(place.id, (last) => {
            const pairOf = dmMembers(last);
            // A lobby direct message lasts only while you're both there, so it isn't reopened.
            if (pairOf) return !lobby && pairOf.every((id) => id === me || place.people.some((one) => one.id === id));
            return !state.ready || state.channels.some((one) => one.id === last);
          }),
    [channel, wide, place.id, place.people, lobby, me, state.ready, state.channels],
  );
  // A conversation picked in the list opens at once, before the address has caught up: the list and the
  // conversation move together, however long the route takes. Only for the address it was picked from.
  const [pick, setPick] = useState<{ id: string; from: string | undefined } | null>(null);
  const pickedNow = pick && pick.from === channel ? pick.id : null;
  const open = pickedNow ?? channel ?? remembered ?? GENERAL_CHANNEL;
  const support = open === SUPPORT_CHANNEL;
  const people = place.people;
  const personById = useMemo(() => new Map(people.map((one) => [one.id, one])), [people]);
  const summary = state.channels.find((one) => one.id === open);
  const pair = dmMembers(open);
  const other = pair ? personById.get(pair[0] === me ? pair[1] : pair[0]) : undefined;
  // What each agent is up to, for the list: at work, or not running.
  const agentStates = new Map(useFloor().map((one) => [one.id, one.agentReady ? "ready" : one.agentState]));

  // A search result picked elsewhere: load back to it here, and point the conversation at it.
  const [target, setTarget] = useState<{ channel: string; seq: number } | null>(null);
  useEffect(() => {
    const seq = takeJump(open);
    if (seq === null) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setTarget({ channel: open, seq });
  }, [open]);
  useEffect(() => {
    if (target?.channel === open && state.ready) chat.reach(open, target.seq);
  }, [target, open, state.ready]);

  // Searching messages from the palette: asked as you type, a moment after you stop.
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<(Found & { q: string }) | null>(null);
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) return;
    let current = true;
    const timer = setTimeout(() => void chat.search(q).then((answer) => current && setFound({ q, ...answer })), 220);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [query]);

  // Reading a conversation marks it read, and asks for its history.
  useEffect(() => {
    if (support) return;
    chat.watch(open);
    return () => chat.watch(null);
  }, [open, support, state.ready]);
  useEffect(() => {
    if (!support && state.ready) chat.warm(open);
  }, [support, state.ready, open]);
  // An old link to the conversation with the team: its panel, over Chat.
  useEffect(() => {
    if (!support) return;
    help.open("chat");
    router.replace(place.paths.chat());
  }, [support, router, place.paths]);
  // A direct message's address with someone missing from it goes nowhere: back to the start.
  const broken = isDm(open) && !pair;
  useEffect(() => {
    if (broken) {
      rememberConversation(place.id, null);
      router.replace(place.paths.chat());
    }
  }, [broken, router, place.paths, place.id]);

  useEffect(() => {
    if (remembered) router.replace(place.paths.chat(remembered));
  }, [remembered, router, place.paths]);
  useEffect(() => {
    if (channel && !broken && channel !== SUPPORT_CHANNEL) rememberConversation(place.id, channel);
  }, [channel, broken, place.id]);

  const channels = state.channels.filter((one) => one.kind === "channel");
  const dms = useDirectMessages(people, state.channels, me);
  const [allPeople, setAllPeople] = useState(false);
  // A big team's list is the people you talk to and whoever's on the floor; the rest are a click (or a search) away.
  const listedDms = allPeople || dms.length <= DM_LIST ? dms : shortList(dms, (id) => open === dmChannelId(me, id) || floor.has(id));
  const presenceOf = (id: string): Presence => floor.get(id) ?? null;

  const title = pair ? (other?.displayName ?? summary?.name ?? "") : (summary?.name ?? open);
  useWindowDetail(support ? undefined : pair ? title : `#${title}`);
  const go = (id: string) => {
    setPick({ id, from: channel });
    router.push(place.paths.chat(id));
  };
  const message = (id: string) => go(dmChannelId(me, id));
  const walkTo = useWalkTo();

  // The same function every render, so messages that didn't change don't draw again (Conversation): the
  // card reads who they are and where, live, as it opens; what it does is always this render's.
  const cardActions = useRef({ message, walkTo });
  useLayoutEffect(() => {
    cardActions.current = { message, walkTo };
  });
  const personCard = useCallback(
    (id: string, name: string, trigger: ReactNode) => <PersonCard id={id} name={name} me={me} actions={cardActions} trigger={trigger} />,
    [me],
  );

  /** Jump to, used: which kind of row (channel, dm, floor, people, a found message). */
  const picked = (kind: string, then: () => void) => {
    track("chat_jump_used", { kind });
    then();
  };
  const items: CommandItem[] = [
    ...channels.map((one) => ({
      id: one.id,
      label: `#${one.name}`,
      group: t("channels"),
      icon: Hash,
      onSelect: () => picked("channel", () => go(one.id)),
    })),
    ...dms.map(({ person }) => ({
      id: person.id,
      label: person.displayName,
      group: t("directMessages"),
      keywords: [person.email ?? ""],
      visual: <AvatarOf id={person.id} size={18} presence={presenceOf(person.id)} />,
      onSelect: () => picked("dm", () => message(person.id)),
    })),
    {
      id: "go-floor",
      label: ts("backToFloor"),
      group: t("actions"),
      icon: MapIcon,
      onSelect: () => picked("floor", () => router.push(place.paths.floor)),
    },
    {
      id: "go-people",
      label: t("invitePeople"),
      group: t("actions"),
      icon: UserPlus,
      onSelect: () => picked("people", () => router.push(place.paths.people)),
    },
  ];

  // Messages the server found for what's typed: who said it, where and when, with the words marked.
  const foundItems: CommandItem[] =
    found && found.q === query.trim()
      ? found.messages.map((message) => {
          const pairOf = dmMembers(message.channel);
          const withId = pairOf ? (pairOf[0] === me ? pairOf[1] : pairOf[0]) : null;
          const where = withId ? (personById.get(withId)?.displayName ?? "") : `#${message.channel}`;
          const text = plainMessage(message.body) || (message.files ?? []).map((file) => file.name).join(", ");
          return {
            id: `message-${message.seq}`,
            label: text,
            labelNode: <Marked text={text} words={found.q} />,
            detail: [personById.get(message.author)?.displayName ?? message.authorName, where, formatDay(message.at)].filter(Boolean).join(" · "),
            group: t("messages"),
            visual: <AvatarOf id={message.author} size={28} />,
            onSelect: () => {
              track("chat_jump_used", { kind: "message" });
              if (message.channel === open) setTarget({ channel: open, seq: message.seq });
              else {
                jumpTo(message.channel, message.seq);
                go(message.channel);
              }
            },
          };
        })
      : [];

  const newChannel = (trigger: React.ReactElement) =>
    lobby ? (
      <span
        className="contents"
        onClickCapture={(event) => {
          event.preventDefault();
          event.stopPropagation();
          place.officesOnly?.("channels");
        }}
      >
        {trigger}
      </span>
    ) : (
      <NewChannel onMade={go} trigger={trigger} />
    );

  return (
    <ShellView
      showDetail={!!channel || !!pickedNow}
      column={
        <>
          <header className="flex h-14 shrink-0 items-center gap-2 px-4">
            <h2 className="me-auto truncate text-[15px] font-semibold tracking-tight text-foreground">{place.name}</h2>
            {newChannel(<IconButton label={t("newChannel")} size="sm" icon={<SquarePen />} bare className="[&_svg]:size-4" />)}
          </header>

          <div className="px-2 pb-2">
            <button
              type="button"
              onClick={() => {
                if (!jump) track("chat_jump_opened");
                setJump(true);
              }}
              className="flex h-9 w-full cursor-pointer items-center gap-2.5 squircle rounded-[14px] border border-border bg-card px-[9px] text-[13px] text-muted-foreground transition-colors hover:border-border-strong hover:text-foreground"
            >
              <span className="flex w-5 shrink-0 justify-center">
                <Search className="size-4" />
              </span>
              <span className="flex-1 text-start">{t("jumpTo")}</span>
              <Kbd>⌘K</Kbd>
            </button>
          </div>

          <nav className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
            <Section title={t("channels")}>
              {/* Until the chat has connected its channels aren't known: their rows' shapes hold the place, so nothing below moves. */}
              {!state.ready &&
                ["w-20", "w-14"].map((width) => (
                  <span key={width} aria-hidden className="flex h-8 items-center gap-2.5 px-2.5">
                    <span className="flex size-5 shrink-0 items-center justify-center">
                      <Hash className="size-4 text-faint" />
                    </span>
                    <Bone className={cn("h-2.5", width)} />
                  </span>
                ))}
              {channels.map((one) => (
                <Row
                  key={one.id}
                  href={place.paths.chat(one.id)}
                  onPick={() => setPick({ id: one.id, from: channel })}
                  warm={one.id}
                  active={one.id === open}
                  unread={one.unread}
                  count={one.mentions ?? 0}
                  icon={<Hash className="size-4" />}
                  label={one.name}
                />
              ))}
              {newChannel(
                <button type="button" className={addRowClass}>
                  <span className={addIconClass}>
                    <Plus className="size-3.5" />
                  </span>
                  {t("addChannel")}
                  {lobby && <Lock className="ms-auto size-3.5 text-faint" />}
                </button>,
              )}
            </Section>

            <Section title={t("directMessages")}>
              {listedDms.map(({ person, summary: dm }) => (
                <Row
                  key={person.id}
                  href={place.paths.chat(dmChannelId(me, person.id))}
                  onPick={() => setPick({ id: dmChannelId(me, person.id), from: channel })}
                  warm={lobby ? undefined : dmChannelId(me, person.id)}
                  active={open === dmChannelId(me, person.id)}
                  unread={dm?.unread ?? 0}
                  count={dm?.unread ?? 0}
                  icon={
                    <AvatarOf
                      id={person.id}
                      size={20}
                      presence={presenceOf(person.id)}
                      className={cn(person.agent && agentStates.get(person.id) === "idle" && "opacity-40")}
                    />
                  }
                  label={person.displayName}
                  trailing={person.agent && agentStates.get(person.id) === "working" && !dm?.unread ? <Comet className="text-foreground" /> : undefined}
                />
              ))}
              {listedDms.length < dms.length && (
                <button type="button" onClick={() => setAllPeople(true)} className={addRowClass}>
                  <span className={addIconClass}>
                    <MoreHorizontal className="size-3.5" />
                  </span>
                  {t("showAllPeople", { count: dms.length })}
                </button>
              )}
              {dms.length === 0 ? (
                <div className="mx-1 mt-1 rounded-[12px] border border-border bg-foreground/[0.02] p-3">
                  <p className="text-[12.5px] leading-snug text-muted-foreground">
                    {lobby ? t("lobbyAlone") : t("aloneHere")}
                  </p>
                  <Link
                    href={place.paths.people}
                    className="mt-2.5 inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-foreground px-3 text-[12.5px] font-medium text-background transition-opacity hover:opacity-90"
                  >
                    <UserPlus className="size-3.5" />
                    {t("invitePeople")}
                  </Link>
                </div>
              ) : (
                <Link href={place.paths.people} className={addRowClass}>
                  <span className={addIconClass}>
                    <UserPlus className="size-3.5" />
                  </span>
                  {t("invitePeople")}
                </Link>
              )}
            </Section>
          </nav>

          <PresenceDock place={place.name} settingsHref={place.paths.settings} />
          <CommandPalette
            items={items}
            open={jump}
            onOpenChange={(next) => {
              if (next && !jump) track("chat_jump_opened");
              setJump(next);
            }}
            placeholder={t("jumpTo")}
            emptyMessage={t("noMatch")}
            onQueryChange={setQuery}
            found={foundItems}
            searching={query.trim().length >= 2 && found?.q !== query.trim() ? t("searching") : undefined}
            note={found?.q === query.trim() && found.held ? t("heldSearch", { days: found.held }) : undefined}
          />
        </>
      }
    >
      {support ? null : (
      <div className="relative flex min-h-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border pe-4 ps-2 sm:px-6">
          <span className="flex md:hidden">
            <IconButton label={ts("back")} size="sm" onClick={() => router.push(place.paths.chat())} icon={<ArrowLeft className="rtl:rotate-180" />} />
          </span>
          {pair ? (
            other ? (
              personCard(
                other.id,
                other.displayName,
                other.agent ? (
                  // An agent: its mark by its name; what it's up to is in the conversation.
                  <button type="button" className="-ms-1 flex min-w-0 cursor-pointer items-center gap-2.5 squircle rounded-[11px] px-1 py-1 hover:bg-muted">
                    <AvatarOf id={other.id} size={24} />
                    <span className="truncate text-[15px] font-semibold text-foreground">{title}</span>
                    <AgentMark client={other.agent.client} label={ts("agent")} />
                    <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
                  </button>
                ) : (
                  <button type="button" className="-ms-1 flex min-w-0 cursor-pointer items-center gap-2.5 squircle rounded-[11px] px-1 py-1 hover:bg-muted">
                    <AvatarOf id={other.id} size={24} presence={presenceOf(other.id)} />
                    <span className="truncate text-[15px] font-semibold text-foreground">{title}</span>
                    <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
                  </button>
                ),
              )
            ) : (
              <span className="truncate text-[15px] font-semibold text-foreground">{title}</span>
            )
          ) : (
            <span className="flex min-w-0 items-center gap-1 text-[15px] font-semibold text-foreground">
              <Hash className="size-4 shrink-0 text-muted-foreground" />
              <span className="truncate">{title}</span>
            </span>
          )}
          <span className="ms-auto" />
          {/* With someone: a wave and Talk, and the conversation made small again, in its window over the floor. */}
          {pair && other && (
            <span className="flex shrink-0 items-center gap-1">
              <PersonKeys id={other.id} name={other.displayName} from="chat" rule={wide} />
              {wide && (
                <IconButton
                  label={t("openOnFloor")}
                  size="sm"
                  className={KEY}
                  onClick={() => {
                    openFloorChatOnFloor(other.id);
                    router.push(place.paths.floor);
                  }}
                  icon={<ShrinkDiagonal />}
                />
              )}
            </span>
          )}
          {!pair && people.length > 0 && (
            <Link
              href={place.paths.people}
              className="squircle flex h-9 items-center rounded-[14px] border border-border pe-3 ps-[5px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground [--face-ring:var(--ui-card)]"
              title={t("members", { count: people.length })}
            >
              <FacesCount people={people} size={24} />
            </Link>
          )}
        </header>

        <ConversationPane
          open={open}
          title={title}
          personCard={personCard}
          target={target?.channel === open ? String(target.seq) : null}
          onTarget={(seq) => setTarget({ channel: open, seq })}
          intro={(empty) =>
            // An agent's is at the other end of it (AgentRest).
            other?.agent ? null : pair && other ? (
              <ConversationIntro
                mark={<AvatarOf id={other.id} size={64} presence={presenceOf(other.id)} />}
                title={other.displayName}
                body={lobby ? t("lobbyDmIntro") : t("dmIntro", { name: other.displayName })}
                actions={
                  empty && (
                    <>
                      <Chip solid icon={<Hand />} onClick={() => chat.say(open, t("starterHi", { name: firstName(other.displayName) }))}>
                        {t("sayHi")}
                      </Chip>
                      <Chip icon={<Coffee />} onClick={() => chat.say(open, t("starterMinute"))}>
                        {t("askMinute")}
                      </Chip>
                      {presenceOf(other.id) && (
                        <Chip icon={<Footprints />} onClick={() => walkTo(other.id)}>
                          {t("walkOver")}
                        </Chip>
                      )}
                    </>
                  )
                }
              />
            ) : (
              <ConversationIntro
                mark={
                  <span className="flex size-14 items-center justify-center squircle rounded-[20px] bg-muted text-muted-foreground">
                    <Hash className="size-7" />
                  </span>
                }
                title={t("channelIntroTitle", { channel: title })}
                body={introFor(open)}
                actions={
                  empty && (
                    <>
                      <Chip solid icon={<Hand />} onClick={() => chat.say(open, t("starterHello"))}>
                        {t("sayHello")}
                      </Chip>
                      <Chip icon={<UserPlus />} onClick={() => router.push(place.paths.people)}>
                        {t("invitePeople")}
                      </Chip>
                    </>
                  )
                }
              />
            )
          }
        />
      </div>
      )}
    </ShellView>
  );

  function introFor(id: string) {
    if (lobby) {
      if (id === "feedback") return t("lobbyFeedback");
      return t("lobbyGeneral");
    }
    return t("channelIntro", { channel: id });
  }
}

/**
 * Everyone you could write to, not just the ones you have: people you have
 * talked to lately first, then everyone else by name.
 */
function useDirectMessages(people: PlacePerson[], channels: ChannelSummary[], me: string) {
  return useMemo(() => {
    const dms = new Map<string, ChannelSummary>();
    for (const one of channels) {
      const pair = one.kind === "dm" ? dmMembers(one.id) : null;
      if (pair) dms.set(pair[0] === me ? pair[1] : pair[0], one);
    }
    return people
      .filter((one) => one.id !== me)
      .map((person) => ({ person, summary: dms.get(person.id) }))
      .sort((a, b) => {
        const at = (b.summary?.lastAt ?? 0) - (a.summary?.lastAt ?? 0);
        return at !== 0 ? at : a.person.displayName.localeCompare(b.person.displayName);
      });
  }, [people, channels, me]);
}

/** Direct messages listed before a long team's list folds. */
const DM_LIST = 10;

/** The people you have talked to, then the ones also worth seeing now, up to the list's length. */
function shortList<T extends { person: PlacePerson; summary?: ChannelSummary }>(dms: T[], worth: (id: string) => boolean): T[] {
  const talked = dms.filter((one) => one.summary?.lastAt);
  const room = Math.max(0, DM_LIST - talked.length);
  const others = dms.filter((one) => !one.summary?.lastAt && worth(one.person.id)).slice(0, room);
  return dms.filter((one) => talked.includes(one) || others.includes(one));
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(true);
  return (
    <div className="mt-3 first:mt-1">
      <button
        type="button"
        onClick={() => setOpen((was) => !was)}
        aria-expanded={open}
        className="flex h-7 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[12.5px] font-medium text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground"
      >
        <ChevronDown className={cn("size-3.5 transition-transform", !open && "-rotate-90 rtl:rotate-90")} />
        {title}
      </button>
      {open && <div className="mt-0.5 flex flex-col gap-px">{children}</div>}
    </div>
  );
}

function Row({
  href,
  onPick,
  warm,
  onClick,
  active,
  unread,
  count,
  icon,
  label,
  trailing,
}: {
  href?: string;
  /** Picked with a plain click: the conversation opens now, ahead of the address. */
  onPick?: () => void;
  /** The conversation it opens, fetched as the pointer rests on it so it opens with its messages. */
  warm?: string;
  onClick?: () => void;
  active: boolean;
  /** Anything unread makes the row bold. */
  unread: number;
  /** What's counted beside it: in a channel only mentions, in a direct message everything (Slack's way). */
  count: number;
  icon: ReactNode;
  label: string;
  trailing?: ReactNode;
}) {
  const reduce = useReducedMotion();
  const className = cn(
    "relative flex h-8 w-full cursor-pointer items-center gap-2.5 squircle rounded-[11px] px-2.5 text-start text-[13.5px] transition-colors",
    // The pill glides in under the picked row, which keeps its hover until it's there.
    active
      ? "text-foreground hover:bg-foreground/[0.05] [--face-ring:var(--ui-muted)]"
      : unread
        ? "font-semibold text-foreground hover:bg-foreground/[0.05]"
        : "text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground",
  );
  const body = (
    <>
      {active && (
        <motion.span
          layoutId="chat-row"
          transition={reduce ? { duration: 0 } : ROW_GLIDE}
          className="absolute inset-0 squircle rounded-[11px] bg-muted"
        />
      )}
      <span className="relative flex size-5 shrink-0 items-center justify-center">{icon}</span>
      <span className="relative min-w-0 flex-1 truncate">{label}</span>
      {trailing && <span className="relative">{trailing}</span>}
      {count > 0 && !active && (
        <span className="relative min-w-[18px] rounded-full bg-brand px-1.5 text-center text-[10.5px] font-semibold leading-[18px] text-brand-foreground tabular-nums">
          {count > 99 ? "99+" : count}
        </span>
      )}
    </>
  );
  return href ? (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      onClick={(event) => {
        if (active) return focusComposer();
        // A click to open it elsewhere (a new tab or window) leaves this one as it is.
        if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) onPick?.();
      }}
      onPointerEnter={warm ? () => chat.warm(warm) : undefined}
      onFocus={warm ? () => chat.warm(warm) : undefined}
      className={className}
    >
      {body}
    </Link>
  ) : (
    <button type="button" onClick={onClick} className={className}>
      {body}
    </button>
  );
}

/** The selected row's pill, between rows: quick and without a bounce, however far it goes. */
const ROW_GLIDE = { type: "spring", visualDuration: 0.2, bounce: 0 } as const;

const addRowClass =
  "flex h-8 w-full cursor-pointer items-center gap-2.5 squircle rounded-[11px] px-2.5 text-[13.5px] text-muted-foreground transition-colors hover:bg-foreground/[0.05] hover:text-foreground";
const addIconClass = "flex size-5 items-center justify-center rounded-md bg-muted";

/** "Ana Lima" to "Ana": how you would start a message to someone. */
function firstName(name: string) {
  return name.trim().split(/\s+/)[0] ?? name;
}

/** A channel is made by naming it. */
function NewChannel({ onMade, trigger }: { onMade: (id: string) => void; trigger: React.ReactElement }) {
  const t = useTranslations("chat");
  const [name, setName] = useState("");
  const clean = cleanChannelName(name);
  return (
    <Menu width={272} align="start" trigger={trigger}>
      <form
        className="p-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          if (!clean) return;
          chat.makeChannel(clean);
          setName("");
          onMade(clean);
        }}
      >
        <p className="mb-2 text-[13px] font-medium text-foreground">{t("newChannel")}</p>
        <label className="flex h-9 items-center gap-1.5 squircle rounded-[12px] border border-border bg-background px-2.5 focus-within:border-foreground/35">
          <Hash className="size-3.5 text-muted-foreground" />
          <input
            autoFocus
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={t("channelName")}
            className="min-w-0 flex-1 bg-transparent text-[16px] text-foreground outline-none placeholder:text-faint md:text-[13px]"
          />
        </label>
        <p className="mt-1.5 min-h-4 text-[11.5px] text-muted-foreground">
          {clean && clean !== name ? `#${clean}` : t("channelHint")}
        </p>
        <button
          type="submit"
          disabled={!clean}
          className="mt-2 flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 squircle rounded-[11px] bg-foreground text-[13px] font-medium text-background disabled:opacity-40"
        >
          <Plus className="size-3.5" />
          {t("create")}
        </button>
      </form>
    </Menu>
  );
}

/** Who someone is, from a face or a name anywhere in chat. */
function PersonCard({
  id,
  name,
  me,
  actions,
  trigger,
}: {
  id: string;
  name: string;
  me: string;
  actions: RefObject<{ message: (id: string) => void; walkTo: (id: string) => void }>;
  trigger: ReactNode;
}) {
  return (
    <Menu align="start" width={264} trigger={trigger as React.ReactElement}>
      <PersonCardBody id={id} name={name} me={me} actions={actions} />
    </Menu>
  );
}

/** What the card says, drawn only while it's open: who they are now, and whether they're on the floor. */
function PersonCardBody({
  id,
  name: given,
  me,
  actions,
}: {
  id: string;
  name: string;
  me: string;
  actions: RefObject<{ message: (id: string) => void; walkTo: (id: string) => void }>;
}) {
  const t = useTranslations("shell");
  const tr = useTranslations("office.roles");
  const person = usePlace().people.find((one) => one.id === id);
  const presence: Presence = useFloorStatus().get(id) ?? null;
  const name = person?.displayName ?? given;
  const role = person?.role;
  const isMe = id === me;
  return (
    <>
      <MenuHeader>
        <AvatarOf id={id} size={56} presence={presence} className="[--face-ring:var(--ui-popover)]" />
        <p className="mt-3 truncate text-[15px] font-semibold text-foreground">{name}</p>
        <p className="truncate text-[12.5px] text-muted-foreground">
          {[person?.agent ? t("agentBy", { name: person.agent.owner }) : role ? tr(role as "admin" | "member") : null, person?.agent ? null : presence ? t("onFloorShort") : t("notOnFloor")]
            .filter(Boolean)
            .join(" · ")}
        </p>
        <Profile id={id} name={name} />
      </MenuHeader>
      {!isMe && (
        <MenuItem icon={<MessageSquare />} onSelect={() => actions.current.message(id)}>
          {t("message")}
        </MenuItem>
      )}
      {!isMe && presence && (
        <MenuItem icon={<Footprints />} onSelect={() => actions.current.walkTo(id)}>
          {t("walkTo")}
        </MenuItem>
      )}
    </>
  );
}

/** Their local time, the link on their profile and what they're listening to, under their name wherever a card opens. */
function Profile({ id, name }: { id: string; name: string }) {
  const t = useTranslations("shell");
  const locale = useLocale();
  const profile = usePerson(id);
  if (!profile) return null;
  const time = profile.timeZone ? timeIn(profile.timeZone, locale) : null;
  const ahead = profile.timeZone ? hoursAhead(profile.timeZone) : 0;
  const hours = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(Math.abs(ahead));
  return (
    <>
      {time && (
        <p className="truncate text-[12.5px] text-muted-foreground">
          {[t("localTime", { time }), ahead ? t(ahead > 0 ? "hoursAhead" : "hoursBehind", { hours }) : null].filter(Boolean).join(" · ")}
        </p>
      )}
      {profile.link && (
        <a
          href={profile.link}
          target="_blank"
          rel="noopener noreferrer nofollow ugc"
          className="mt-2 flex max-w-full items-center gap-1.5 truncate text-[12.5px] font-medium text-foreground underline-offset-2 hover:underline"
        >
          <ExternalLink className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate">{profile.link.replace(/^https?:\/\//, "").replace(/\/$/, "")}</span>
        </a>
      )}
      {profile.spotify && <SpotifyActivity share={profile.spotify} name={name} className="mt-3" />}
    </>
  );
}

/** A found message's words around what was looked for, with that part marked. */
function Marked({ text, words }: { text: string; words: string }) {
  const fold = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const at = fold(text).indexOf(fold(words));
  if (at < 0) return <>{text}</>;
  // Some words before it, so the match isn't lost off the end of a long line.
  const reach = Math.max(0, at - 28);
  // ...starting on a word, not halfway into one.
  const space = text.indexOf(" ", reach);
  const from = reach === 0 ? 0 : space >= 0 && space < at ? space + 1 : reach;
  return (
    <>
      {from > 0 && "…"}
      {text.slice(from, at)}
      <mark className="rounded-[4px] bg-brand/15 px-0.5 text-foreground">{text.slice(at, at + words.length)}</mark>
      {text.slice(at + words.length)}
    </>
  );
}

/** "Oct 12", or the time if it was today. */
function formatDay(at: number): string {
  const day = new Date(at);
  return day.toDateString() === new Date().toDateString()
    ? day.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : day.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
