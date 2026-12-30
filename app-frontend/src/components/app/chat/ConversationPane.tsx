"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocale, useNow, useTranslations } from "next-intl";
import { ImagePlus } from "web-shared/components/ui/icons";
import { dmMembers, type ChatMessage } from "shared-protocol/chat";
import { chat } from "@/lib/ChatSocket";
import { useChat, useTyping } from "@/lib/useChat";
import { useAuth } from "@/contexts/AuthContext";
import { discard, upload } from "@/lib/chatFiles";
import { mentionsIn } from "@/lib/mentions";
import { cn } from "web-shared/lib/utils";
import { usePlace } from "../place";
import { Conversation, type Line } from "./Conversation";
import { Held } from "./Held";
import { addToComposer, Composer, focusComposer } from "./Composer";
import { useAgentNow } from "@/components/agents/AgentState";
import { useFloor } from "@/lib/floor";
import { AgentLine, Fold, RestingCard } from "@/components/agents/AgentPanel";
import { RoamingOrb } from "@/components/agents/AgentOrb";
import { NotifyStrip } from "./NotifyStrip";
import type { OrbLook } from "@/lib/agentOrb";
import { endTalk, reaches, talkEnded, talkIn, talkUntil } from "@/lib/agentTalk";

/** Each message's row, kept with the message itself (the store replaces a message when it changes). */
const rows = new WeakMap<ChatMessage, Line>();

/**
 * One conversation, read and written: its messages and the box under them,
 * the same wherever it's open (Chat, or its small window over the floor).
 * Where it's open says what goes round it (a header, what sits above the
 * first message); this has everything said in it, what you're answering,
 * who's typing, and files dropped on it.
 */
export function ConversationPane({
  open,
  title,
  intro,
  personCard,
  target = null,
  onTarget,
  compact = false,
}: {
  open: string;
  /** What it's called, for the box's placeholder and the drop note: a person's name, or a channel's. */
  title: string;
  /** Above the first message; told whether nothing has been said yet, to offer a way to start. */
  intro: (empty: boolean) => ReactNode;
  personCard?: (id: string, name: string, trigger: ReactNode) => ReactNode;
  /** A message to bring into view (a search result, a quote pressed). */
  target?: string | null;
  onTarget?: (seq: number) => void;
  /** In a small window over the floor: the floor keeps its keys, and the room is tighter. */
  compact?: boolean;
}) {
  const t = useTranslations("chat");
  const place = usePlace();
  const lobby = place.kind === "lobby";
  const state = useChat();
  const { user } = useAuth();
  const me = user?.id ?? state.me;
  const people = place.people;
  const personById = useMemo(() => new Map(people.map((one) => [one.id, one])), [people]);
  const names = useMemo(() => new Map(people.map((one) => [one.id, one.displayName])), [people]);
  // Who "@" offers: everyone in the office but you. The lobby has strangers in it, so nobody there.
  const mentionable = useMemo(() => (lobby ? [] : people.filter((one) => one.id !== me)), [lobby, people, me]);
  const summary = state.channels.find((one) => one.id === open);
  const pair = dmMembers(open);
  const otherId = pair ? (pair[0] === me ? pair[1] : pair[0]) : null;
  const other = otherId ? personById.get(otherId) : undefined;
  const history = state.history[open];
  // Up in an empty box: edit your last message here.
  const [editLast, setEditLast] = useState(0);
  const [dragging, setDragging] = useState(false);

  // Where the new messages start, as it was when you opened this conversation.
  const [firstUnread, setFirstUnread] = useState<{ channel: string; id: string | null }>({ channel: "", id: null });
  if (firstUnread.channel !== open && history) {
    const unread = summary?.unread ?? 0;
    const first = unread > 0 ? history[Math.max(history.length - unread, 0)] : undefined;
    setFirstUnread({ channel: open, id: first ? String(first.seq) : null });
  }

  // Files: the lobby asks for an office; an office takes them.
  const onFiles = (files: File[]) => {
    if (!files.length) return;
    if (lobby) return place.officesOnly?.("attachments");
    addToComposer(files);
  };

  const myName = personById.get(me)?.displayName ?? user?.displayName ?? "";
  const pendingHere = state.pending[open];
  // Agents at work now: the plan each is on (its latest here) keeps turning.
  const floor = useFloor();
  const working = floor
    .filter((one) => one.agentState === "working")
    .map((one) => one.id)
    .sort()
    .join(",");
  // Built again only when this conversation (or the names in it) changed, not on another channel's traffic.
  // Each message's row is kept while the message and the names in it are the same, so a new message, a
  // reaction or someone typing draws only the rows that changed (Conversation's rows are memoized).
  const lines = useMemo(() => {
    const busy = new Set(working.split(",").filter(Boolean));
    const latestPlan = new Map<string, number>();
    const latestAsk = new Map<string, number>();
    for (const message of history ?? []) {
      if (message.card?.kind === "plan") latestPlan.set(message.author, message.seq);
      if (message.card?.kind === "ask") latestAsk.set(message.author, message.seq);
    }
    const lines: Line[] = (history ?? []).map((message) => {
      const authorName = personById.get(message.author)?.displayName ?? message.authorName;
      const replyName = message.reply && ((message.reply.author && personById.get(message.reply.author)?.displayName) || message.reply.authorName);
      // A plan is live while its agent works on it; a question, until it's answered or asked again.
      const live =
        message.card?.kind === "plan"
          ? busy.has(message.author) && latestPlan.get(message.author) === message.seq
          : message.card?.kind === "ask" && message.card.answer === undefined && latestAsk.get(message.author) === message.seq;
      const agent = personById.get(message.author)?.agent ?? undefined;
      const kept = rows.get(message);
      if (kept && kept.agent?.client === agent?.client && !kept.agent === !agent && kept.authorName === authorName && kept.reply?.authorName === replyName && !!kept.live === live) return kept;
      const line: Line = {
        id: String(message.seq),
        key: message.nonce,
        author: message.author,
        authorName,
        agent,
        body: message.body,
        at: message.at,
        files: message.files,
        mentions: message.mentions,
        reactions: message.reactions,
        edited: message.edited,
        meeting: message.meeting,
        talk: message.talk,
        card: message.card,
        live,
        reply: message.reply && {
          id: String(message.reply.seq),
          author: message.reply.author,
          authorName: replyName,
          body: message.reply.body,
          files: message.reply.files,
          gone: message.reply.gone,
          held: message.reply.held,
        },
      };
      rows.set(message, line);
      return line;
    });

    // What you said that's still on its way, after the rest, in the place it will take.
    for (const pending of pendingHere ?? []) {
      const answered = pending.replyTo !== undefined ? history?.find((one) => one.seq === pending.replyTo) : undefined;
      lines.push({
        id: `pending:${pending.nonce}`,
        key: pending.nonce,
        sending: pending.failed ? "failed" : "sending",
        author: me,
        authorName: myName,
        body: pending.body,
        at: pending.at,
        files: pending.files,
        mentions: pending.mentions,
        reply: answered && {
          id: String(answered.seq),
          author: answered.author,
          authorName: personById.get(answered.author)?.displayName ?? answered.authorName,
          body: answered.body,
          files: answered.files?.length,
        },
      });
    }
    return lines;
  }, [history, pendingHere, personById, me, myName, working]);

  // Who else is writing here: one or two by name, more as "several".
  const writing = [...useTyping(open).entries()]
    .filter(([id]) => id !== me)
    .map(([id, one]) => ({ id, name: personById.get(id)?.displayName ?? one.name }));

  // In a channel, the agent you're talking with, if you are (lib/agentTalk): named once, it hears what you say next.
  const clock = useNow({ updateInterval: 20_000 });
  const [endedHere, setEndedHere] = useState<{ channel: string; seq: number } | null>(null);
  const talking = useMemo(() => {
    if (pair || lobby || !history) return null;
    const isAgent = (id: string) => !!personById.get(id)?.agent;
    const authorOf = (seq?: number) => (seq === undefined ? undefined : history.find((one) => one.seq === seq)?.author);
    const said = [
      ...history,
      ...(pendingHere ?? []).map((one) => ({ author: me, at: one.at, mentions: one.mentions, reply: { author: authorOf(one.replyTo) } })),
    ];
    return talkIn(said, me, isAgent, Math.max(talkEnded(open), endedHere?.channel === open ? endedHere.seq : 0));
  }, [pair, lobby, history, pendingHere, personById, me, open, endedHere]);
  const busyWithIt = !!talking && talking.agents.some((id) => working.split(",").includes(id) || writing.some((one) => one.id === id));
  const talk = talking && talkUntil(talking, busyWithIt) > clock.getTime() ? talking : null;

  // Who else is writing: an agent that has its own line here says it there.
  const spoken = new Set(pair ? (other?.agent ? [other.id] : []) : (talk?.agents ?? []));
  const typists = writing.filter((one) => !spoken.has(one.id));
  const typingLine =
    typists.length === 0
      ? null
      : typists.length === 1
        ? t("typingOne", { name: typists[0].name })
        : typists.length === 2
          ? t("typingTwo", { a: typists[0].name, b: typists[1].name })
          : t("typingMany");

  // With an agent: what it's up to, whether it has picked up what you said, and a word when it isn't running.
  const tPanel = useTranslations("agentPanel");
  const locale = useLocale();
  const tAgent = useTranslations("agentState");
  const agentNow = useAgentNow(other?.agent ? other.id : null);
  const seenSeq = state.seen[open] ?? 0;
  const lastLine = lines.at(-1);
  // Under your last message to it: picked up, or (it isn't waiting for messages now) read on its next call or run.
  const mineLast = !!agentNow && !!lastLine && lastLine.author === me && !lastLine.sending;
  const seen = !mineLast ? null : Number(lastLine.id) <= seenSeq ? "seen" : agentNow.listening ? null : "later";
  // Its orb and its words, in one place at a time: the card at the top while it rests, the line over the box
  // while it's at something or needs you. In a channel only the line, for as long as you're talking with it.
  const talkNow = useAgentNow(talk?.agents[0]);
  const itsIds = other?.agent ? [other.id] : (talk?.agents ?? []);
  const itsNow = agentNow ?? talkNow;
  const thinking = writing.some((one) => itsIds.includes(one.id));
  // It's waiting on an answer, and it's here that it asked: not from someone else, elsewhere.
  const asksHere =
    itsNow?.state === "waiting" && (lines.some((line) => line.live && line.card?.kind === "ask" && itsIds.includes(line.author)) || (!!lastLine && itsIds.includes(lastLine.author)));
  const look: OrbLook = !itsNow
    ? "listening"
    : asksHere
      ? "asking"
      : thinking && !itsNow.doing
        ? "thinking"
        : itsNow.state === "idle"
          ? "off"
          : itsNow.state === "working" && !itsNow.ready
            ? "working"
            : "listening";
  const resting = look === "listening" || look === "off";
  const slot = agentNow ? (resting ? "card" : "line") : talk && itsNow ? "line" : null;
  const itsNames = new Intl.ListFormat(locale, { type: "conjunction" }).format(itsIds.map((id) => personById.get(id)?.displayName ?? ""));
  const doing = look === "working" ? itsNow?.doing : null;
  const lineWords = agentNow
    ? look === "asking"
      ? tAgent("needsYou")
      : (doing ?? tAgent(look === "thinking" ? "thinking" : "working"))
    : itsIds.length > 1
      ? tPanel("severalListen", { names: itsNames })
      : look === "asking"
        ? tPanel("itNeedsYou", { name: itsNames })
        : look === "off"
          ? tPanel("itsOff", { name: itsNames })
          : look === "listening"
            ? tPanel("itListens", { name: itsNames })
            : doing
              ? `${itsNames}: ${doing}`
              : tPanel(look === "thinking" ? "itThinks" : "itWorks", { name: itsNames });
  const agentPlaceholder =
    agentNow && other
      ? look === "asking"
        ? tAgent("answer", { name: other.displayName })
        : look === "off"
          ? tAgent("forLater", { name: other.displayName })
          : null
      : null;
  const pane = useRef<HTMLDivElement>(null);

  // The message being answered, in this conversation; another conversation forgets it.
  const [replyingTo, setReplyingTo] = useState<{ channel: string; line: Line } | null>(null);
  const reply = replyingTo?.channel === open ? replyingTo.line : null;

  // A lobby direct message is never stored: the conversation lasts while you are both here.
  // It ended once they left; before the floor has said who is here, it is simply loading.
  const ended = lobby && !!otherId && !other && !!state.left[otherId];
  useEffect(() => {
    if (lobby && otherId && other && state.ready && !summary) chat.openDm(otherId);
  }, [lobby, otherId, other, state.ready, summary]);

  // Nothing said here yet: the intro offers a way to start.
  const empty = !!history && history.length === 0 && !(state.more[open] ?? false);
  const named = pair ? title : `#${title}`;

  // What a message's buttons do: the same functions every render, so the rows can skip drawing again;
  // each reads this render's conversation and people when it's used.
  const now = useRef({ open, mentionable, me, onTarget });
  useLayoutEffect(() => {
    now.current = { open, mentionable, me, onTarget };
  });
  const acts = useMemo(
    () => ({
      react: (line: Line, emoji: string, on: boolean) => chat.react(Number(line.id), emoji, on, now.current.open),
      edit: (line: Line, body: string) => {
        const { open, mentionable, me } = now.current;
        chat.edit(Number(line.id), body, open, mentionsIn(body, mentionable, me));
      },
      remove: (line: Line) => chat.remove(Number(line.id), now.current.open),
      reply: (line: Line) => {
        setReplyingTo({ channel: now.current.open, line });
        focusComposer();
      },
      openReply: (id: string) => now.current.onTarget?.(Number(id)),
      older: () => chat.older(now.current.open),
      resend: (line: Line) => line.key && chat.resend(now.current.open, line.key),
      discard: (line: Line) => line.key && chat.discard(now.current.open, line.key),
      answer: (line: Line, answer: string) => {
        const { open, mentionable, me } = now.current;
        chat.say(open, answer, [], mentionsIn(answer, mentionable, me), Number(line.id));
      },
    }),
    [],
  );

  return (
    /* The whole conversation takes a dropped file, the way any chat does. */
    <div
      ref={pane}
      className="relative flex min-h-0 flex-1 flex-col"
      onDragEnter={(event) => event.dataTransfer.types.includes("Files") && setDragging(true)}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false);
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.files.length) return;
        event.preventDefault();
        setDragging(false);
        onFiles([...event.dataTransfer.files]);
      }}
    >
      {ended ? (
        <div className="flex flex-1 items-center justify-center p-8 text-center">
          <p className="max-w-sm text-[14px] leading-relaxed text-muted-foreground">
            {t("gone", { name: (otherId && state.left[otherId]) || summary?.name || "" })}
          </p>
        </div>
      ) : (
        <>
          {agentNow && other && (
            <Fold key={`card-${open}`} open={resting}>
              <RestingCard id={other.id} now={agentNow} compact={compact} />
            </Fold>
          )}
          {agentNow && resting && (
            <div aria-hidden className="pointer-events-none relative z-[1] h-0">
              <div className="absolute inset-x-0 top-0 h-6 bg-linear-to-b from-card to-transparent" />
            </div>
          )}
          <Conversation
            key={`conversation-${open}`}
            lines={lines}
            me={me}
            more={state.more[open] ?? false}
            held={state.held[open] ? <Held days={state.held[open]} href={`${place.paths.settings}#plan`} /> : undefined}
            onOlder={acts.older}
            firstUnread={firstUnread.channel === open ? firstUnread.id : null}
            editLast={editLast}
            onReact={acts.react}
            onEdit={acts.edit}
            names={names}
            target={target}
            // A lobby direct message is never stored, so there's nothing to wait for.
            loading={!history && !(lobby && pair)}
            onDelete={acts.remove}
            onReply={acts.reply}
            onOpenReply={onTarget ? acts.openReply : undefined}
            onResend={acts.resend}
            onDiscard={acts.discard}
            personCard={personCard}
            intro={intro(empty)}
            compact={compact}
            typing={typists}
            typingLabel={typingLine}
            seen={seen}
            onAnswer={acts.answer}
          />

          {!lobby && (
            <Fold key={`line-${open}`} open={slot === "line"}>
              <AgentLine
                words={lineWords}
                busy={(look === "thinking" || look === "working") && itsIds.length === 1}
                strong={look === "asking"}
                compact={compact}
                // Not while it's busy, where it would look like it stops the work.
                onEnd={
                  talk && resting
                    ? () => {
                        const seq = history?.at(-1)?.seq ?? 0;
                        endTalk(open, seq);
                        setEndedHere({ channel: open, seq });
                      }
                    : undefined
                }
                endLabel={tPanel("stopTalking", { name: itsNames })}
              />
            </Fold>
          )}
          {!lobby && <RoamingOrb key={`orb-${open}`} look={look} slot={slot} root={pane} />}
          <Composer
            key={`composer-${open}`}
            placeholder={agentPlaceholder ?? (pair ? t("sayTo", { name: title }) : t("say", { channel: named }))}
            onSend={(text, files) => {
              const named = mentionsIn(text, mentionable, me);
              chat.say(open, text, files, named, reply ? Number(reply.id) : undefined, reaches(talk, named, reply?.author, me));
              setReplyingTo(null);
            }}
            replying={reply && { name: reply.authorName }}
            onCancelReply={() => setReplyingTo(null)}
            onTyping={(on) => chat.typing(open, on)}
            onFiles={onFiles}
            onVoiceBlocked={lobby ? () => place.officesOnly?.("voice") : undefined}
            onAttachBlocked={lobby ? () => place.officesOnly?.("attachments") : undefined}
            upload={lobby ? undefined : (file, progress, signal) => upload(place.id, file, progress, signal)}
            discard={lobby ? undefined : discard}
            people={mentionable}
            draftKey={`${place.id}:${open}`}
            onEditLast={() => setEditLast((was) => was + 1)}
            note={state.slowDown ? t("slowDown") : state.notHere ? t("notHere") : null}
            catchKeys={!compact}
            compact={compact}
            above={
              // The lobby's one channel has no mentions: there, it's someone writing to you.
              <NotifyStrip words={pair ? t("notifyReply", { name: title }) : t(lobby ? "notifyMessage" : "notifyMention")} compact={compact} />
            }
          />
        </>
      )}

      {dragging && (
        <div
          className={cn(
            "pointer-events-none absolute z-20 flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-foreground/30 bg-card/90 text-center backdrop-blur-sm",
            compact ? "inset-2" : "inset-3",
          )}
        >
          <span className="flex size-12 items-center justify-center rounded-2xl bg-muted text-foreground">
            <ImagePlus className="size-6" />
          </span>
          <p className="px-4 text-[15px] font-semibold text-foreground">{t("dropHere", { channel: named })}</p>
          {lobby && <p className="text-[13px] text-muted-foreground">{t("dropLobby")}</p>}
        </div>
      )}
    </div>
  );
}
