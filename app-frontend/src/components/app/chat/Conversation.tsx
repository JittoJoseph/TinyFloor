"use client";

import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useFormatter, useLocale, useNow, useTranslations } from "next-intl";
import { AgentMark } from "@/lib/agentClients";
import { AlertCircle, ArrowDown, Check, CheckCheck, Clock, Copy, Download, FileText, ImagePlus, Pencil, Reply, SmilePlus, Trash2 } from "web-shared/components/ui/icons";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { isPicture, isVoice, type AgentCard, type ChatFile, type ChatMeeting } from "shared-protocol/chat";
import { AgentCardView } from "./AgentCards";
import { MeetingCard } from "./MeetingCard";
import { TalkCard } from "./TalkCard";
import { VoiceMessage } from "./VoiceMessage";
import { fileUrl, sizeOf } from "@/lib/chatFiles";
import { Viewer } from "./Viewer";
import { Loader } from "@/components/motion/loader";
import { EASE_OUT } from "@/lib/ease";
import { cn } from "web-shared/lib/utils";
import { focusComposer } from "./Composer";
import { Formatted } from "./Formatted";
import { formatKey } from "@/lib/chatEditing";
import { plainMessage } from "shared-protocol/chatFormat";
import { AvatarOf, AvatarStack } from "@/components/character/Avatar";

export interface Line {
  /** Said by an AI agent: the tool it runs in, whose mark goes by its name. */
  agent?: { client?: string | null };
  id: string;
  /** What React knows it by, when that's not its id: a message keeps it from being shown to being sent. */
  key?: string;
  /** Still on its way ("sending"), or not sent ("failed"): yours, shown before the room confirmed it. */
  sending?: "sending" | "failed";
  author: string;
  authorName: string;
  body: string;
  at: number;
  files?: ChatFile[];
  /** Who it mentions, by id. */
  mentions?: string[];
  reactions?: Record<string, string[]>;
  /** When it was last edited, if it was. */
  edited?: number;
  /** Drawn instead of the author's face: the TinyFloor mark on the team's answers in a ticket. */
  mark?: ReactNode;
  /** The message this answers: who said it and how it began, or that it's gone. */
  reply?: { id: string; author?: string; authorName?: string; body?: string; files?: number; gone?: boolean; held?: boolean };
  /** The main meeting's card, drawn in place of a message. */
  meeting?: ChatMeeting;
  /** Its author asked to talk, from the floor: a card in place of a message. */
  talk?: boolean;
  /** An agent's card under its words: its plan, a question with answers, or what it got done. */
  card?: AgentCard;
  /** An agent's card that's still going: a plan it's on, a question nobody has answered. */
  live?: boolean;
  /** Its plan waits on someone's answer. */
  paused?: boolean;
  /** Its plan is done with: it has said what it got done since. */
  over?: boolean;
}

const QUICK = ["👍", "❤️", "😂", "🎉", "👀", "✅"];
/** Messages this close together from one person read as one run, under one face. */
const RUN_MS = 5 * 60_000;
/** With an agent, a quiet stretch this long gets its own time. */
const LULL_MS = 60 * 60_000;

/**
 * A conversation, the way Slack lays one out: days under a sticky label, runs
 * of messages under one face and name, a line where the new ones start, and
 * the beginning of the channel at the very top. Give each conversation its
 * own key, so opening another starts at its latest message. Sending always
 * brings you down to what you sent; Up in the box edits your last message
 * (`editLast` changes each time it's asked), and finishing an edit hands the
 * cursor back to the box. A message that mentions you is marked, and `target`
 * (a search result) is brought into view and lit for a moment.
 *
 * With an agent it's laid out as a talk with one (`plain`): a column down the
 * middle, what you said in bubbles on the right and its words as text, no
 * faces, resting on the box when there's little of it.
 */
export function Conversation({
  lines,
  me,
  intro,
  held,
  more,
  onOlder,
  firstUnread,
  onReact,
  onEdit,
  onDelete,
  onReply,
  onOpenReply,
  personCard,
  editLast,
  names,
  target,
  loading = false,
  onResend,
  onDiscard,
  typing = [],
  typingLabel = null,
  seen = null,
  onAnswer,
  plain = false,
  foot,
}: {
  lines: Line[];
  me: string;
  /** What sits above the first message, once there is nothing older. */
  intro: ReactNode;
  /** Instead, when there are older messages the office's plan doesn't show (Held). */
  held?: ReactNode;
  more: boolean;
  onOlder?: () => void;
  /** The first message you had not read when you opened this. */
  firstUnread?: string | null;
  onReact?: (line: Line, emoji: string, on: boolean) => void;
  /** Where your own messages can be changed (the lobby): change one, or take it back. */
  onEdit?: (line: Line, body: string) => void;
  onDelete?: (line: Line) => void;
  /** Answer this message: the box below says who you're replying to. */
  onReply?: (line: Line) => void;
  /** A reply's quote was pressed: bring the message it answers into view. */
  onOpenReply?: (id: string) => void;
  /** Wraps a face or a name so pressing it shows who that is. */
  personCard?: (id: string, name: string, trigger: ReactNode) => ReactNode;
  /** Changes when Up was pressed in an empty box: your last message opens for editing. */
  editLast?: number;
  /** People's names by id, for the mentions in what they said. */
  names?: Map<string, string>;
  /** A message to bring into view: a search result. */
  target?: string | null;
  /** Its messages are on their way: nothing is said until they're here, then they fade in. */
  loading?: boolean;
  /** A message that wasn't sent: tried again, or let go of. */
  onResend?: (line: Line) => void;
  onDiscard?: (line: Line) => void;
  /** Who else is writing here now, and that said in words, for those who can't see the faces. */
  typing?: Typist[];
  typingLabel?: string | null;
  /**
   * Under your last message to an agent: it picked it up ("seen"), or it
   * isn't waiting for messages now and reads it when it next runs ("later").
   */
  seen?: "seen" | "later" | null;
  /** One of an agent's answers to its question was pressed: sent as your answer to it. */
  onAnswer?: (line: Line, answer: string) => void;
  /** With an agent: its own layout. */
  plain?: boolean;
  /** After the last message: an agent at work, or free for what's next. */
  foot?: ReactNode;
}) {
  const t = useTranslations("chat");
  // One message is edited at a time, so Up in the box can open the right one.
  const [editing, setEditing] = useState<string | null>(null);
  const lastMine = onEdit ? lines.findLast((line) => line.author === me && line.body) : undefined;
  const asked = useRef(editLast);
  useEffect(() => {
    if (editLast === asked.current) return;
    asked.current = editLast;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (lastMine) setEditing(lastMine.id);
  }, [editLast, lastMine]);
  // Opening or closing one message's edit; the same function for every row, so rows stay memoized.
  const onEditing = useCallback((id: string, on: boolean) => {
    if (on) return setEditing(id);
    setEditing(null);
    focusComposer();
  }, []);
  const box = useRef<HTMLDivElement>(null);
  const inside = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const lastTop = useRef(0);
  const [behind, setBehind] = useState(false);
  const firstId = lines[0]?.id;
  const lastId = lines.at(-1)?.id;
  const heightBefore = useRef(0);
  const reduce = useReducedMotion();
  // Opened before its messages had come: they fade in when they do. Opened with them
  // already here (seen before, or fetched ahead), they're simply there.
  const [arrived] = useState(loading);
  // What's said after it first showed eases in, one message at a time; a page of
  // older ones loaded above doesn't.
  const [settledAt, setSettledAt] = useState<number | null>(loading ? null : (lines.at(-1)?.at ?? 0));
  if (!loading && settledAt === null) setSettledAt(lines.at(-1)?.at ?? 0);

  // New messages: follow them if you were at the bottom, otherwise say so. Your own always come into view.
  const lastAuthor = lines.at(-1)?.author;
  // Only the newest meeting card can still be the one going on.
  const latestMeeting = lines.findLast((line) => line.meeting)?.id;
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    if (atEnd.current || lastAuthor === me) {
      element.scrollTop = element.scrollHeight;
      atEnd.current = true;
      setBehind(false);
    } else setBehind(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastId]);

  // Someone starts writing while you're at the bottom: their bubble comes into view under the last message.
  const typingKey = typing.map((one) => one.id).join(",");
  useLayoutEffect(() => {
    const element = box.current;
    if (element && typingKey && atEnd.current) element.scrollTop = element.scrollHeight;
  }, [typingKey]);

  // Less room for them (the box growing, a line opening over it), or more of them (a plan opening, a picture
  // arriving): what you were reading at the end stays in view.
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const watch = new ResizeObserver(() => {
      if (atEnd.current) element.scrollTop = element.scrollHeight;
    });
    watch.observe(element);
    if (inside.current) watch.observe(inside.current);
    return () => watch.disconnect();
  }, []);

  // Older messages arrived above: keep what you were reading where it was.
  useLayoutEffect(() => {
    const element = box.current;
    if (!element || !heightBefore.current) return;
    element.scrollTop += element.scrollHeight - heightBefore.current;
    heightBefore.current = 0;
  }, [firstId]);

  // A search result: once it's loaded, scroll to it and light it up for a moment.
  const [lit, setLit] = useState<string | null>(null);
  const reached = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!target || reached.current === target) return;
    const row = box.current?.querySelector<HTMLElement>(`[data-line="${CSS.escape(target)}"]`);
    if (!row) return;
    reached.current = target;
    row.scrollIntoView({ block: "center" });
    atEnd.current = false;
    setLit(target);
    // Again as messages arrive: the one looked for may be in the page that just came.
  }, [target, lines.length]);
  useEffect(() => {
    if (!lit) return;
    const timer = setTimeout(() => setLit(null), 2200);
    return () => clearTimeout(timer);
  }, [lit]);

  // A reply's quote: the message it answers, brought into view and lit; asked for first if it isn't loaded.
  const askOlder = useRef(onOpenReply);
  const calm = useRef(reduce);
  useLayoutEffect(() => {
    askOlder.current = onOpenReply;
    calm.current = reduce;
  });
  const openReply = useCallback((id: string) => {
    const row = box.current?.querySelector<HTMLElement>(`[data-line="${CSS.escape(id)}"]`);
    if (!row) return askOlder.current?.(id);
    row.scrollIntoView({ block: "center", behavior: calm.current ? "auto" : "smooth" });
    atEnd.current = false;
    // Lit again even if it was the last one lit.
    setLit(null);
    requestAnimationFrame(() => setLit(id));
  }, []);

  // Nearing the top asks for the page before it, a screen or two ahead, so scrolling up doesn't stop for it.
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const sentinel = top.current;
    if (!sentinel || !more || !onOlder) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        heightBefore.current = box.current?.scrollHeight ?? 0;
        onOlder();
      },
      { root: box.current, rootMargin: "1200px 0px 0px 0px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [more, onOlder, firstId]);

  const days = useMemo(() => byDay(lines), [lines]);

  return (
    <div
      className="relative min-h-0 flex-1 [container-type:inline-size]"
    >
      <div
        ref={box}
        onScroll={(event) => {
          const element = event.currentTarget;
          // Only moving up leaves the end: more below (a plan opening as it lands) doesn't.
          if (element.scrollHeight - element.scrollTop - element.clientHeight < 60) atEnd.current = true;
          else if (element.scrollTop < lastTop.current) atEnd.current = false;
          lastTop.current = element.scrollTop;
          if (atEnd.current) setBehind(false);
        }}
        className="absolute inset-0 overflow-y-auto overflow-x-hidden overscroll-contain"
      >
        {/* As wide as the box under it: the scrollbar lies in the gutter instead of pushing everything in. */}
        <div ref={inside} className={cn("flex min-h-full w-[100cqi] flex-col pb-4", plain && "justify-end")}>
        <div ref={top} />
        {loading ? (
          <Patiently />
        ) : (
          <motion.div
            initial={arrived ? (reduce ? { opacity: 0 } : { opacity: 0, y: 6 }) : false}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.24, ease: EASE_OUT }}
          >
            {more ? (
              <div className="flex justify-center py-6 text-muted-foreground">
                <Loader variant="dots" size={16} />
              </div>
            ) : (
              (held ??
                (intro ? (
                  <div className="px-[var(--chat-gutter)] pb-1 pt-8">{intro}</div>
                ) : (
                  // Room above the first day, so its sticky pill starts on its line rather than pushed off it.
                  <div className="h-2" />
                )))
            )}

            {days.map((day) => (
              <section key={day.key}>
                {plain ? <Stamp at={day.at} day /> : <DayLabel at={day.at} />}
                {day.lines.map((line, index) => {
                  const previous = day.lines[index - 1];
                  const lull = plain && !!previous && line.at - previous.at > LULL_MS;
                  if (line.talk) {
                    return (
                      <Fragment key={line.key ?? line.id}>
                        {line.id === firstUnread && <NewLine label={t("new")} />}
                        <Arrive fresh={settledAt !== null && line.at > settledAt}>
                          <TalkCard author={line.author} authorName={line.authorName} at={line.at} me={me} />
                        </Arrive>
                      </Fragment>
                    );
                  }
                  if (line.meeting) {
                    return (
                      <Fragment key={line.id}>
                        <Arrive fresh={settledAt !== null && line.at > settledAt}>
                          <MeetingCard meeting={line.meeting} latest={line.id === latestMeeting} />
                        </Arrive>
                      </Fragment>
                    );
                  }
                  // A reply always shows whose it is, under the message it answers.
                  const grouped = !!previous && !previous.meeting && !previous.talk && !line.reply && previous.author === line.author && line.at - previous.at < RUN_MS;
                  // Right under a day's line, or the line where the new ones start: that line has the room already.
                  const first = !previous || line.id === firstUnread;
                  // After more than words (steps, answers, a picture), the next in the run stands a little further off.
                  const apart = !!previous && !!(previous.card || previous.files?.length || Object.keys(previous.reactions ?? {}).length);
                  const fresh = settledAt !== null && line.at > settledAt;
                  // On its way, there is nothing to do to it yet: no reactions, edits or replies.
                  const settled = !line.sending;
                  return (
                    <Fragment key={line.key ?? line.id}>
                      {lull && <Stamp at={line.at} />}
                      {line.id === firstUnread && !plain && <NewLine label={t("new")} />}
                      <Arrive fresh={fresh}>
                        <Message
                          line={line}
                          plain={plain}
                          grouped={grouped && (plain || line.id !== firstUnread)}
                          first={first}
                          apart={apart}
                          me={me}
                          onReact={settled ? onReact : undefined}
                          onEdit={settled && line.author === me ? onEdit : undefined}
                          onAnswer={line.card?.kind === "ask" && line.live && line.author !== me ? onAnswer : undefined}
                          onDelete={settled && line.author === me ? onDelete : undefined}
                          onReply={settled ? onReply : undefined}
                          onResend={onResend}
                          onDiscard={onDiscard}
                          onOpenReply={openReply}
                          // An answer right under the question it answers needs no quote of it.
                          quoted={!(line.reply && previous?.card?.kind === "ask" && previous.id === line.reply.id)}
                          personCard={personCard}
                          editing={editing === line.id}
                          onEditing={onEditing}
                          names={names}
                          lit={lit === line.id}
                        />
                      </Arrive>
                    </Fragment>
                  );
                })}
              </section>
            ))}
          </motion.div>
        )}
        {!loading && seen && typing.length === 0 && <Seen later={seen === "later"} plain={plain} />}
        {!loading && foot}
        <AnimatePresence initial={false}>
          {!loading && typing.length > 0 && (
            <motion.div
              key="typing"
              initial={reduce ? { opacity: 0 } : { opacity: 0, transform: "translateY(6px) scale(0.96)" }}
              animate={{ opacity: 1, transform: "translateY(0px) scale(1)" }}
              exit={{ opacity: 0, transition: { duration: 0.12 } }}
              transition={{ duration: 0.2, ease: EASE_OUT }}
              className="origin-bottom-left"
            >
              <Typing people={typing} label={typingLabel} />
            </motion.div>
          )}
        </AnimatePresence>
        </div>
      </div>

      <AnimatePresence>
        {behind && (
          <motion.button
            type="button"
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, y: 8 }}
            transition={{ duration: 0.18, ease: EASE_OUT }}
            onClick={() => {
              const element = box.current;
              if (element) element.scrollTo({ top: element.scrollHeight, behavior: reduce ? "auto" : "smooth" });
              setBehind(false);
            }}
            className="absolute bottom-3 left-1/2 z-10 squircle flex h-8 -translate-x-1/2 cursor-pointer items-center gap-1.5 rounded-full bg-foreground px-3.5 text-[12px] font-medium text-background shadow-float"
          >
            <ArrowDown className="size-3.5" />
            {t("latest")}
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  );
}

/**
 * The message a reply answers, above it: a thin line curling down from the
 * face column into the reply, then a small face, the name and how it began,
 * the way Discord shows it. Pressing it brings that message into view.
 */
function Quote({ reply, onOpen, plain, mine }: { reply: NonNullable<Line["reply"]>; onOpen?: (id: string) => void; plain: boolean; mine: boolean }) {
  const t = useTranslations("chat");
  return (
    // 20 tall, 4 clear of the name under it; the small face sits on the text column, as the name does.
    <div className={cn("relative mb-1 flex h-5 items-center", plain ? mine && "justify-end ps-10" : "ps-12")}>
      {/* From over the middle of the face below (its column is 36 wide) to 4 short of the small face, 3 clear of the face. */}
      {!plain && <span aria-hidden className="absolute start-[17px] top-[9px] h-[12px] w-[27px] rounded-ss-[6px] border-s-2 border-t-2 border-border" />}
      <button
        type="button"
        disabled={reply.gone || reply.held || !onOpen}
        onClick={() => onOpen?.(reply.id)}
        className="group/quote flex min-w-0 max-w-full cursor-pointer items-center gap-1.5 text-[13px] leading-5 disabled:cursor-default"
      >
        {reply.gone || reply.held ? (
          <span className="italic text-faint">{t(reply.held ? "replyHeld" : "replyGone")}</span>
        ) : (
          <>
            <AvatarOf id={reply.author ?? ""} size={14} />
            <span className="shrink-0 font-medium text-foreground/70 transition-colors group-hover/quote:text-foreground">{reply.authorName}</span>
            {reply.body ? (
              <span className="truncate text-muted-foreground transition-colors group-hover/quote:text-foreground/80" data-ph-mask>
                {plainMessage(reply.body).replace(/\s+/g, " ")}
              </span>
            ) : reply.files ? (
              <span className="flex items-center gap-1 text-muted-foreground">
                <ImagePlus className="size-3.5" />
                {t("replyFiles", { count: reply.files })}
              </span>
            ) : null}
          </>
        )}
      </button>
    </div>
  );
}

/** A message said just now comes up into place; one that was already here is just there. */
function Arrive({ fresh, children }: { fresh: boolean; children: ReactNode }) {
  if (!fresh) return children;
  return (
    <motion.div
      initial={{ opacity: 0, transform: "translateY(8px)" }}
      animate={{ opacity: 1, transform: "translateY(0px)" }}
      transition={{ duration: 0.2, ease: EASE_OUT }}
    >
      {children}
    </motion.div>
  );
}

export interface Typist {
  id: string;
  name: string;
}

/** Under your last message to an agent: picked up, or waiting for its next run. */
function Seen({ later, plain }: { later: boolean; plain: boolean }) {
  const t = useTranslations("agentState");
  return (
    <p
      className={cn(
        "flex items-center gap-1 pt-1 text-[11.5px] text-muted-foreground",
        plain ? "justify-end px-[var(--chat-gutter)]" : "ps-[calc(var(--chat-gutter)+48px)]",
      )}
    >
      {later ? <Clock className="size-3.5" /> : <CheckCheck className="size-3.5" />}
      {later ? t("later") : t("seen")}
    </p>
  );
}

/**
 * Someone writing here, where what they're writing will land: their face and
 * a small bubble of dots under the last message, like a message on its way.
 * Several show a few of their faces stacked, as a meeting card does.
 */
function Typing({ people, label }: { people: Typist[]; label: string | null }) {
  return (
    <div role="status" aria-label={label ?? undefined} title={label ?? undefined} className="flex items-center gap-3 px-[var(--chat-gutter)] pt-3">
      {people.length === 1 ? (
        <span className="flex w-9 shrink-0 justify-center">
          <AvatarOf id={people[0].id} name={people[0].name} size={28} />
        </span>
      ) : (
        <AvatarStack people={people} size={24} max={TYPING_FACES} className="min-w-9" />
      )}
      <div className="squircle flex h-7 items-center rounded-[14px] bg-muted px-3 text-muted-foreground">
        <span className="typing-dots" aria-hidden>
          <span />
          <span />
          <span />
        </span>
      </div>
    </div>
  );
}

/** How many faces a typing bubble shows; the rest go without saying. */
const TYPING_FACES = 3;

/** Waiting on a conversation's messages: nothing at first, so a quick load never flickers; dots if it takes a while. */
function Patiently() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 400);
    return () => clearTimeout(timer);
  }, []);
  return <div className="flex flex-1 items-center justify-center text-muted-foreground">{slow && <Loader variant="dots" size={16} />}</div>;
}

function byDay(lines: Line[]) {
  const days: Array<{ key: string; at: number; lines: Line[] }> = [];
  for (const line of lines) {
    const key = new Date(line.at).toDateString();
    const last = days.at(-1);
    if (last?.key === key) last.lines.push(line);
    else days.push({ key, at: line.at, lines: [line] });
  }
  return days;
}

/** The day in words, as near as it can be said: today, yesterday, or its date. */
function useDay(at: number) {
  const t = useTranslations("chat");
  const format = useFormatter();
  const now = useNow({ updateInterval: 60_000 });
  const day = new Date(at);
  const today = new Date(now);
  const yesterday = new Date(now);
  yesterday.setDate(today.getDate() - 1);
  if (day.toDateString() === today.toDateString()) return t("today");
  if (day.toDateString() === yesterday.toDateString()) return t("yesterday");
  return format.dateTime(day, {
    weekday: "long",
    month: "long",
    day: "numeric",
    ...(day.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }),
  });
}

function DayLabel({ at }: { at: number }) {
  const label = useDay(at);
  // The pill sticks while its day is on screen; the line stays where the day begins.
  return (
    <>
      <div className="pointer-events-none sticky top-2 z-[5] flex h-0 justify-center">
        <span className="squircle mt-6 h-7 -translate-y-1/2 rounded-full border border-border bg-card px-3 text-[12px] font-medium leading-[26px] text-foreground shadow-[0_1px_2px_rgb(0_0_0/0.05)]">
          {label}
        </span>
      </div>
      <div className="flex h-12 items-center px-[var(--chat-gutter)]" aria-hidden>
        <span className="h-px flex-1 bg-border" />
      </div>
    </>
  );
}

/** With an agent: when what follows was said, in the middle, the day with it where one begins. */
function Stamp({ at, day: withDay = false }: { at: number; day?: boolean }) {
  const format = useFormatter();
  const day = useDay(at);
  const time = format.dateTime(new Date(at), { hour: "numeric", minute: "2-digit" });
  return <p className="px-[var(--chat-gutter)] pb-1 pt-7 text-center text-[12.5px] tabular-nums text-faint">{withDay ? `${day} ${time}` : time}</p>;
}

/** Where the new messages start: a line across, the word in a small tag in its middle. */
function NewLine({ label }: { label: string }) {
  return (
    <div className="relative my-2.5 flex h-5 items-center gap-2 px-[var(--chat-gutter)]" role="separator">
      <span className="h-px flex-1 bg-brand/25" />
      <span className="squircle rounded-[8px] bg-brand px-2 text-[11px] font-semibold leading-5 text-brand-foreground">{label}</span>
      <span className="h-px flex-1 bg-brand/25" />
    </div>
  );
}

/** One message; drawn again only when it, or how it sits among the rest, changed. */
const Message = memo(function Message({
  line,
  grouped,
  first,
  apart,
  me,
  onReact,
  onEdit,
  onDelete,
  onReply,
  onOpenReply,
  personCard,
  editing: isEditing,
  onEditing,
  names,
  lit,
  onResend,
  onDiscard,
  onAnswer,
  quoted = true,
  plain = false,
}: {
  line: Line;
  /** With an agent: yours in a bubble on the right, its words as text. */
  plain?: boolean;
  grouped: boolean;
  /** Right under a line across: no room of its own above it. */
  first: boolean;
  /** Under more than words, in the same run. */
  apart: boolean;
  /** Whether a reply shows what it answers above it. */
  quoted?: boolean;
  me: string;
  onReact?: (line: Line, emoji: string, on: boolean) => void;
  onEdit?: (line: Line, body: string) => void;
  onDelete?: (line: Line) => void;
  onReply?: (line: Line) => void;
  onOpenReply?: (id: string) => void;
  personCard?: (id: string, name: string, trigger: ReactNode) => ReactNode;
  editing: boolean;
  onEditing: (id: string, on: boolean) => void;
  names?: Map<string, string>;
  lit?: boolean;
  onResend?: (line: Line) => void;
  onDiscard?: (line: Line) => void;
  onAnswer?: (line: Line, answer: string) => void;
}) {
  const t = useTranslations("chat");
  const tShell = useTranslations("shell");
  const format = useFormatter();
  const [copied, setCopied] = useState(false);
  // The words while they're being changed; opening the edit starts from what was sent.
  const [draft, setDraft] = useState(line.body);
  const [wasEditing, setWasEditing] = useState(isEditing);
  if (isEditing !== wasEditing) {
    setWasEditing(isEditing);
    if (isEditing) setDraft(line.body);
  }
  const editing = isEditing ? draft : null;
  const setEditing = (value: string | null) => {
    if (value === null) return onEditing(line.id, false);
    setDraft(value);
    if (!isEditing) onEditing(line.id, true);
  };
  const [confirming, setConfirming] = useState(false);
  const time = format.dateTime(new Date(line.at), { hour: "numeric", minute: "2-digit" });
  const card = (trigger: ReactNode) => (personCard ? personCard(line.author, line.authorName, trigger) : trigger);
  const reactions = Object.entries(line.reactions ?? {});
  // Mentioned: marked down its edge, so it stands out in a long channel without shouting.
  const forMe = !!line.mentions?.includes(me);
  const mentioned = (line.mentions ?? []).map((id) => ({ id, displayName: names?.get(id) ?? "" }));
  const mine = plain && line.author === me;

  return (
    <div
      data-line={line.id}
      className={cn(
        "group relative px-[var(--chat-gutter)] transition-colors duration-700",
        plain ? (grouped ? "pt-3" : "pt-5") : "py-0.5",
        !plain && (grouped ? apart && "mt-1.5" : !first && "mt-2 pt-1.5"),
        lit ? "bg-brand/[0.12]" : plain ? null : forMe ? "bg-brand/[0.06] hover:bg-brand/[0.09]" : "hover:bg-muted/50",
        !plain && forMe && "shadow-[inset_2px_0_0_var(--color-brand)]",
      )}
    >
      {line.reply && quoted && <Quote reply={line.reply} onOpen={onOpenReply} plain={plain} mine={mine} />}
      <div className="flex gap-3">
      {!plain && <div className="w-9 shrink-0">
        {grouped ? (
          // One line, wider than the face's column if it must: it reaches back into the padding, never under the text.
          <span className="flex justify-end whitespace-nowrap pt-[3px] text-[10.5px] tabular-nums text-faint opacity-0 group-hover:opacity-100">
            {time}
          </span>
        ) : line.mark ? (
          line.mark
        ) : (
          card(
            <button type="button" className="cursor-pointer rounded-full" aria-label={line.authorName}>
              <AvatarOf id={line.author} size={36} />
            </button>,
          )
        )}
      </div>}

      <div
        className={cn(
          "min-w-0 flex-1",
          mine && "flex flex-col items-end",
          mine && editing === null && "ps-10",
          line.sending === "sending" && "opacity-55 transition-opacity duration-300",
        )}
      >
        {!grouped && !plain && (
          <div className="flex items-baseline gap-2 leading-5">
            {card(
              <button type="button" className="cursor-pointer text-[14px] font-semibold text-foreground hover:underline">
                {line.authorName}
              </button>,
            )}
            {line.agent && <AgentMark client={line.agent.client} label={tShell("agent")} className="-ms-0.5 self-center" />}
            <span className="text-[11.5px] tabular-nums text-faint">{time}</span>
          </div>
        )}
        {editing !== null ? (
          <form
            className={cn("mt-0.5", plain && "w-full")}
            onSubmit={(event) => {
              event.preventDefault();
              const body = editing.trim();
              if (body && body !== line.body) onEdit?.(line, body);
              setEditing(null);
            }}
          >
            <textarea
              autoFocus
              // Carry on from the end of what you wrote, as you would in the box below.
              onFocus={(event) => event.currentTarget.setSelectionRange(event.currentTarget.value.length, event.currentTarget.value.length)}
              value={editing}
              rows={Math.min(6, editing.split("\n").length)}
              onChange={(event) => setEditing(event.target.value)}
              onKeyDown={(event) => {
                if (formatKey(event)) return;
                if (event.key === "Escape") setEditing(null);
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }}
              className="w-full resize-none squircle rounded-[16px] border border-border bg-card px-3 py-2 text-[16px] leading-[1.45] text-foreground outline-none focus:border-foreground/35 md:text-[14px]"
            />
            <div className="mt-1.5 flex gap-1.5">
              <button type="submit" className="squircle h-7 cursor-pointer rounded-[10px] bg-foreground px-3 text-[12px] font-medium text-background">
                {t("save")}
              </button>
              <button type="button" onClick={() => setEditing(null)} className="squircle h-7 cursor-pointer rounded-[10px] px-3 text-[12px] text-muted-foreground hover:bg-muted">
                {t("cancel")}
              </button>
            </div>
          </form>
        ) : (
          // A plan's words are its title, on its card.
          line.body && line.card?.kind !== "plan" && (
            <div
              dir="auto"
              data-ph-mask
              title={plain ? time : undefined}
              className={cn(
                "max-w-full break-words text-[14px] [&>*+*]:mt-1",
                plain ? "leading-[1.5] text-foreground" : "leading-[1.45] text-foreground/90",
                mine && "squircle rounded-[18px] rounded-ee-[6px] bg-muted px-3.5 py-2",
              )}
            >
              <Formatted
                text={line.body}
                mentioned={mentioned}
                me={me}
                after={line.edited && <span className="ms-1.5 text-[11px] text-faint">({t("edited")})</span>}
              />
            </div>
          )
        )}
        {!!line.files?.length && <Files files={line.files} />}
        {/* With the agent alone, a question is answered in the box, and what you answered is your next message. */}
        {line.card && !(plain && line.card.kind === "ask") && (
          <AgentCardView card={line.card} title={line.body} live={!!line.live} paused={line.paused} over={line.over} onAnswer={onAnswer && ((answer) => onAnswer(line, answer))} />
        )}

        {line.sending === "failed" && (
          <p role="alert" className="mt-0.5 flex items-center gap-1.5 text-[12px] leading-5">
            <AlertCircle className="size-3.5 shrink-0 text-destructive" aria-hidden />
            <span className="text-destructive">{t("notSent")}</span>
            <span aria-hidden className="text-faint">·</span>
            <button type="button" onClick={() => onResend?.(line)} className="cursor-pointer font-medium text-foreground hover:underline">
              {t("sendAgain")}
            </button>
            <span aria-hidden className="text-faint">·</span>
            <button type="button" onClick={() => onDiscard?.(line)} className="cursor-pointer text-muted-foreground hover:text-foreground hover:underline">
              {t("discard")}
            </button>
          </p>
        )}

        {reactions.length > 0 && (
          <div className="mt-1.5 flex flex-wrap gap-1">
            {reactions.map(([emoji, people]) => {
              const mine = people.includes(me);
              return (
                <button
                  key={emoji}
                  type="button"
                  disabled={!onReact}
                  onClick={() => onReact?.(line, emoji, !mine)}
                  className={cn(
                    "squircle flex h-6 cursor-pointer items-center gap-1 rounded-full border px-2 text-[12px] transition-colors",
                    mine
                      ? "border-brand/40 bg-brand/10 text-foreground"
                      : "border-border bg-card text-muted-foreground hover:border-border-strong",
                  )}
                >
                  <span>{emoji}</span>
                  <span className="tabular-nums">{people.length}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      </div>

      {/* What you can do to a message, on hover or focus; nothing yet while it's on its way. */}
      <div className={cn("absolute z-[6]", "-top-3.5 hidden items-center gap-0.5 squircle rounded-[16px] border border-border bg-popover p-0.5 shadow-float", "end-[var(--chat-gutter)]", !line.sending && "focus-within:flex group-has-[:focus-visible]:flex group-hover:flex")}>
        {onReact &&
          QUICK.slice(0, 4).map((emoji) => (
            <button
              key={emoji}
              type="button"
              aria-label={emoji}
              onClick={() => onReact(line, emoji, !line.reactions?.[emoji]?.includes(me))}
              className="flex size-7 cursor-pointer items-center justify-center squircle rounded-[11px] text-[14px] hover:bg-muted"
            >
              {emoji}
            </button>
          ))}
        {onReact && (
          <MoreReactions onPick={(emoji) => onReact(line, emoji, !line.reactions?.[emoji]?.includes(me))} label={t("react")} />
        )}
        {onReply && editing === null && (
          <button
            type="button"
            aria-label={t("reply")}
            title={t("reply")}
            onClick={() => onReply(line)}
            className="flex size-7 cursor-pointer items-center justify-center squircle rounded-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <Reply className="size-3.5" />
          </button>
        )}
        {onEdit && editing === null && (
          <button
            type="button"
            aria-label={t("edit")}
            title={t("edit")}
            onClick={() => setEditing(line.body)}
            className="flex size-7 cursor-pointer items-center justify-center squircle rounded-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <Pencil className="size-3.5" />
          </button>
        )}
        {onDelete &&
          (confirming ? (
            <button
              type="button"
              onClick={() => onDelete(line)}
              onBlur={() => setConfirming(false)}
              autoFocus
              className="flex h-7 cursor-pointer items-center squircle rounded-[11px] bg-destructive px-2 text-[12px] font-medium text-white"
            >
              {t("deleteConfirm")}
            </button>
          ) : (
            <button
              type="button"
              aria-label={t("delete")}
              title={t("delete")}
              onClick={() => setConfirming(true)}
              className="flex size-7 cursor-pointer items-center justify-center squircle rounded-[11px] text-muted-foreground hover:bg-muted hover:text-destructive"
            >
              <Trash2 className="size-3.5" />
            </button>
          ))}
        <button
          type="button"
          aria-label={t("copy")}
          title={t("copy")}
          onClick={async () => {
            await navigator.clipboard?.writeText(line.body).catch(() => {});
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
          className="flex size-7 cursor-pointer items-center justify-center squircle rounded-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
        </button>
      </div>
    </div>
  );
});

/** The biggest a single picture is drawn in a message; its own shape decides the rest. */
const PICTURE = { width: 360, height: 280 };

/**
 * What came with a message: a voice message as its player; pictures, drawn
 * at their own shape (one on its own, several as a grid of squares) and
 * opened full size on a click; any other file as a card that downloads it.
 */
function Files({ files }: { files: ChatFile[] }) {
  const t = useTranslations("chat");
  const locale = useLocale();
  const [viewing, setViewing] = useState<ChatFile | null>(null);
  const pictures = files.filter((file) => isPicture(file));
  const voices = files.filter((file) => isVoice(file));
  const others = files.filter((file) => !isPicture(file) && !isVoice(file));
  const single = pictures.length === 1 ? pictures[0] : null;
  const fit = single?.width && single.height ? Math.min(1, PICTURE.width / single.width, PICTURE.height / single.height) : 1;

  return (
    <div className="mt-2 flex flex-col items-start gap-1.5">
      {voices.map((file) => (
        <VoiceMessage key={file.key} file={file} />
      ))}
      {single ? (
        <button
          type="button"
          onClick={() => setViewing(single)}
          aria-label={t("openPicture", { name: single.name })}
          className="block max-w-full cursor-zoom-in overflow-hidden squircle rounded-[16px] border border-border bg-muted"
          // Its own shape, at most the picture's box, and never wider than the column on a phone.
          style={
            single.width && single.height
              ? { width: Math.round(single.width * fit), aspectRatio: `${single.width} / ${single.height}` }
              : { width: PICTURE.width, aspectRatio: "4 / 3" }
          }
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={fileUrl(single)} alt={single.name} loading="lazy" className="ph-no-capture size-full object-cover" />
        </button>
      ) : (
        pictures.length > 1 && (
          <div className="grid grid-cols-2 gap-1.5">
            {pictures.map((file) => (
              <button
                key={file.key}
                type="button"
                onClick={() => setViewing(file)}
                aria-label={t("openPicture", { name: file.name })}
                className="block size-[8.5rem] cursor-zoom-in overflow-hidden squircle rounded-[16px] border border-border bg-muted sm:size-40"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={fileUrl(file)} alt={file.name} loading="lazy" className="ph-no-capture size-full object-cover" />
              </button>
            ))}
          </div>
        )
      )}
      {others.map((file) => (
        <a
          key={file.key}
          href={fileUrl(file, true)}
          download={file.name}
          className="group/file flex h-14 w-[22.5rem] max-w-full items-center gap-3 squircle rounded-[16px] border border-border bg-card px-3 transition-colors hover:border-border-strong"
        >
          <span className="flex size-9 shrink-0 items-center justify-center squircle rounded-[11px] bg-muted text-muted-foreground">
            <FileText className="size-[18px]" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-medium text-foreground">{file.name}</span>
            <span className="block text-[11.5px] text-muted-foreground">
              {[extensionLabel(file.name), sizeOf(file.size, locale)].filter(Boolean).join(" · ")}
            </span>
          </span>
          <Download className="size-4 shrink-0 text-faint transition-colors group-hover/file:text-foreground" />
        </a>
      ))}
      {viewing && <Viewer file={viewing} onClose={() => setViewing(null)} />}
    </div>
  );
}

/** "PDF", "DOCX": what kind of file, from its name. */
function extensionLabel(name: string): string {
  const found = /\.([a-z0-9]{1,6})$/i.exec(name);
  return found ? found[1].toUpperCase() : "";
}

function MoreReactions({ onPick, label }: { onPick: (emoji: string) => void; label: string }) {
  const [open, setOpen] = useState(false);
  const holder = useRef<HTMLSpanElement>(null);
  // A press anywhere else, or Escape, puts the extra reactions away.
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => !holder.current?.contains(event.target as Node) && setOpen(false);
    const escape = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", away);
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("pointerdown", away);
      window.removeEventListener("keydown", escape);
    };
  }, [open]);
  return (
    <span ref={holder} className="relative flex">
      <button
        type="button"
        aria-label={label}
        title={label}
        onClick={() => setOpen((was) => !was)}
        className="flex size-7 cursor-pointer items-center justify-center squircle rounded-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        <SmilePlus className="size-3.5" />
      </button>
      {open && (
        // Two rows of four, so it fits under the actions in the small window over the floor as well as in Chat.
        <span className="absolute end-0 top-8 z-10 grid grid-cols-[repeat(4,1.75rem)] gap-0.5 squircle rounded-[16px] border border-border bg-popover p-0.5 shadow-float">
          {["🙌", "🔥", "💯", "🙏", "🤔", "😮", "👀", "✅"].map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => {
                onPick(emoji);
                setOpen(false);
              }}
              className="flex size-7 cursor-pointer items-center justify-center squircle rounded-[11px] text-[14px] hover:bg-muted"
            >
              {emoji}
            </button>
          ))}
        </span>
      )}
    </span>
  );
}

/** The top of a conversation: what this is and who can read it. */
export function ConversationIntro({
  mark,
  title,
  body,
  actions,
}: {
  mark: ReactNode;
  title: string;
  body: ReactNode;
  /** Ways to start, while nothing has been said. */
  actions?: ReactNode;
}) {
  return (
    <div className="max-w-xl">
      <div className="mb-3">{mark}</div>
      <h3 className="text-[20px] font-semibold tracking-tight text-foreground">{title}</h3>
      <p className="mt-1 text-[14px] leading-relaxed text-muted-foreground">{body}</p>
      {actions && <div className="mt-4 flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
