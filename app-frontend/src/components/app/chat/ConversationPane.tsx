"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocale, useNow, useTranslations } from "next-intl";
import { ImagePlus } from "web-shared/components/ui/icons";
import { dmMembers, type ChatFile, type ChatMessage } from "shared-protocol/chat";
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
import { AgentAtWork, AgentHears, AgentRest, Fold } from "@/components/agents/AgentPanel";
import { NotifyStrip } from "./NotifyStrip";
import { splitQuestion } from "@/lib/agentAsk";
import { plainMessage } from "shared-protocol/chatFormat";
import { endTalk, reaches, talkEnded, talkIn, talkUntil } from "@/lib/agentTalk";

/** An agent's own words for what's next head the block under the conversation when they're this short. */
const HEADING_MAX = 90;

/** At most 45rem across, and never closer to the sides than any other chat. */
const AGENT_GUTTER = "[--chat-gutter:max(1rem,calc((100%-45rem)/2))] sm:[--chat-gutter:max(1.5rem,calc((100%-45rem)/2))]";

/** Each message's row, kept with the message itself (the store replaces a message when it changes). */
const rows = new WeakMap<ChatMessage, Line>();

/**
 * One conversation, read and written: its messages and the box under them,
 * the same wherever it's open (Chat, or its small window over the floor).
 * Where it's open says what goes round it (a header, what sits above the
 * first message); this has everything said in it, what you're answering,
 * who's typing, and files dropped on it. With an agent it's laid out as a talk
 * with one: its questions in the box, and at the end what it's at, or, when
 * it's free, what it could do next.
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
  // Agents at work now: the plan each is on (its latest here) keeps turning; waiting on an answer, it's held where it is.
  const floor = useFloor();
  const idsOf = (list: typeof floor) =>
    list
      .map((one) => one.id)
      .sort()
      .join(",");
  const working = idsOf(floor.filter((one) => one.agentState === "working" && !one.agentReady));
  const waiting = idsOf(floor.filter((one) => one.agentState === "waiting"));
  // Built again only when this conversation (or the names in it) changed, not on another channel's traffic.
  // Each message's row is kept while the message and the names in it are the same, so a new message, a
  // reaction or someone typing draws only the rows that changed (Conversation's rows are memoized).
  const lines = useMemo(() => {
    const busy = new Set(working.split(","));
    const held = new Set(waiting.split(","));
    const wrapped = new Set<number>();
    const latestPlan = new Map<string, number>();
    const latestAsk = new Map<string, number>();
    for (const message of history ?? []) {
      if (message.card?.kind === "plan") latestPlan.set(message.author, message.seq);
      if (message.card?.kind === "ask") latestAsk.set(message.author, message.seq);
      // It said what it got done: the plan before it is done with, whether or not it ticked the last of it.
      if (message.card?.kind === "result") {
        const plan = latestPlan.get(message.author);
        if (plan !== undefined) wrapped.add(plan);
        latestPlan.delete(message.author);
      }
    }
    const lines: Line[] = (history ?? []).map((message) => {
      const authorName = personById.get(message.author)?.displayName ?? message.authorName;
      const replyName = message.reply && ((message.reply.author && personById.get(message.reply.author)?.displayName) || message.reply.authorName);
      // A plan is live while its agent works on it; a question, until it's answered or asked again.
      const live =
        message.card?.kind === "plan"
          ? (busy.has(message.author) || held.has(message.author)) && latestPlan.get(message.author) === message.seq
          : message.card?.kind === "ask" && message.card.answer === undefined && latestAsk.get(message.author) === message.seq;
      const paused = live && message.card?.kind === "plan" && held.has(message.author);
      const over = wrapped.has(message.seq);
      const agent = personById.get(message.author)?.agent ?? undefined;
      const kept = rows.get(message);
      if (kept && kept.agent?.client === agent?.client && !kept.agent === !agent && kept.authorName === authorName && kept.reply?.authorName === replyName && !!kept.live === live && !!kept.paused === paused && !!kept.over === over) return kept;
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
        paused,
        over,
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
  }, [history, pendingHere, personById, me, myName, working, waiting]);

  // Who else is writing here: one or two by name, more as "several".
  const writing = [...useTyping(open).entries()]
    .filter(([id]) => id !== me)
    .map(([id, one]) => ({ id, name: personById.get(id)?.displayName ?? one.name }));

  // In a channel, the agent you're talking with, if you are (lib/agentTalk): named once, it hears what you say next.
  const clock = useNow({ updateInterval: 20_000 });
  const [endedHere, setEndedHere] = useState<{ channel: string; seq: number } | null>(null);
  const direct = !!pair;
  const talking = useMemo(() => {
    if (direct || lobby || !history) return null;
    const isAgent = (id: string) => !!personById.get(id)?.agent;
    const authorOf = (seq?: number) => (seq === undefined ? undefined : history.find((one) => one.seq === seq)?.author);
    const said = [
      ...history,
      ...(pendingHere ?? []).map((one) => ({ author: me, at: one.at, mentions: one.mentions, reply: { author: authorOf(one.replyTo) } })),
    ];
    return talkIn(said, me, isAgent, Math.max(talkEnded(open), endedHere?.channel === open ? endedHere.seq : 0));
  }, [direct, lobby, history, pendingHere, personById, me, open, endedHere]);
  const isAt = (id: string) => working.split(",").includes(id) || writing.some((one) => one.id === id);
  const busyWithIt = !!talking && talking.agents.some(isAt);
  const talk = talking && talkUntil(talking, busyWithIt) > clock.getTime() ? talking : null;

  // Who else is writing: an agent at work here is shown as that, not as someone typing.
  const typists = writing.filter((one) => !personById.get(one.id)?.agent);
  const typingLine =
    typists.length === 0
      ? null
      : typists.length === 1
        ? t("typingOne", { name: typists[0].name })
        : typists.length === 2
          ? t("typingTwo", { a: typists[0].name, b: typists[1].name })
          : t("typingMany");

  const tPanel = useTranslations("agentPanel");
  const locale = useLocale();
  const tAgent = useTranslations("agentState");
  const agent = other?.agent ? other : null;
  const agentNow = useAgentNow(agent?.id);
  const seenSeq = state.seen[open] ?? 0;
  const lastLine = lines.at(-1);
  // Under your last message to it: picked up, or (it isn't waiting for messages now) read on its next call or run.
  const mineLast = !!agentNow && !!lastLine && lastLine.author === me && !lastLine.sending;
  const seen = !mineLast ? null : Number(lastLine.id) <= seenSeq ? "seen" : agentNow.listening ? null : "later";

  // The last thing said is an agent's offer of what's next: it's on nothing till someone takes it up.
  const offers = lastLine?.live && lastLine.card?.kind === "ask" && lastLine.card.next ? lastLine.author : null;
  const isBusy = (id: string) => isAt(id) && (id !== offers || writing.some((one) => one.id === id));
  // The agents at work for you here: the one you're with, or in a channel those you're talking with and any writing back.
  // One whose plan is the last thing said here shows it there already.
  const atWork = (agent ? [agent.id] : [...new Set([...(talk?.agents ?? []), ...writing.map((one) => one.id)])]).filter(
    (id) => personById.get(id)?.agent && isBusy(id) && !(lastLine?.author === id && lastLine.live && lastLine.card?.kind === "plan"),
  );
  const wordsFor = (id: string) => {
    const now = floor.find((one) => one.id === id);
    return (now?.agentState === "working" && !now.agentReady && now.note?.text) || tAgent(writing.some((one) => one.id === id) ? "thinking" : "working");
  };

  // Its question still open at the end of the conversation. With the agent alone it moves to where it's answered: the
  // box, or, when it's only offering what's next, the block under the last message. The rest of its words stay above.
  const openAsk = lastLine?.live && lastLine.card?.kind === "ask" && lastLine.author !== me ? lastLine : null;
  const askCard = openAsk?.card?.kind === "ask" ? openAsk.card : null;
  const parts = agent && openAsk ? splitQuestion(openAsk.body) : null;
  const question = parts?.question ? plainMessage(parts.question).trim() : null;
  const offering = !!askCard && (askCard.next ?? !!agentNow?.ready);
  const asking = !!agent && !!askCard && !offering;
  // Free, or not running: that's what's at the end. Not in the moment between your message and it picking that up.
  const off = agentNow?.state === "idle";
  const resting =
    !!agent && !!agentNow && !isBusy(agent.id) && (off || (!asking && agentNow.state === "working" && !(mineLast && seen !== "seen") && !lastLine?.sending));
  const heading = offering && resting && !off && question && question.length <= HEADING_MAX ? question : null;
  const said = (asking && question) || heading ? parts?.said : undefined;
  const shown =
    !openAsk || said === undefined || said === openAsk.body
      ? lines
      : said || openAsk.files?.length
        ? [...lines.slice(0, -1), { ...openAsk, body: said }]
        : lines.slice(0, -1);
  const itsNames = new Intl.ListFormat(locale, { type: "conjunction" }).format((talk?.agents ?? []).map((id) => personById.get(id)?.displayName ?? ""));
  // In a channel, its question is under its message, and what you write to it next answers it.
  const channelAsk = !agent && openAsk && talk?.agents.includes(openAsk.author) ? openAsk : null;
  const placeholder = askCard && (asking || channelAsk)
    ? tAgent(askCard.options.length ? "orType" : "typeAnswer")
    : agent && agentNow
      ? off
        ? tAgent("forLater")
        : resting
          ? tAgent("askFor", { name: agent.displayName })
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
  // Pressed, or written: to its question as an answer, so the question knows it has one.
  const say = (text: string, files: ChatFile[] = []) => {
    const named = mentionsIn(text, mentionable, me);
    const to = reply ? Number(reply.id) : (agent && openAsk) || (channelAsk && !named.length) ? Number(openAsk!.id) : undefined;
    chat.say(open, text, files, named, to, reaches(talk, named, reply?.author, me));
    setReplyingTo(null);
  };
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
      className={cn(
        "relative flex min-h-0 flex-1 flex-col",
        // One left and right edge for everything said and the box it's written in; an agent's talk is a column down the middle.
        compact ? "[--chat-gutter:0.875rem]" : agent ? AGENT_GUTTER : "[--chat-gutter:1rem] sm:[--chat-gutter:1.5rem]",
      )}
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
          <Conversation
            key={`conversation-${open}`}
            lines={shown}
            plain={!!agent}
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
            typing={typists}
            typingLabel={typingLine}
            seen={atWork.length ? null : seen}
            onAnswer={acts.answer}
            foot={
              agent && !lobby ? (
                <>
                  {atWork.map((id) => (
                    <AgentAtWork key={id} id={id} words={wordsFor(id)} face={false} />
                  ))}
                  {empty && resting ? (
                    <AgentRest id={agent.id} name={agent.displayName} off={off} first asks={null} picks={[]} onPick={say} compact={compact} />
                  ) : (
                    <Fold open={resting}>
                      <AgentRest
                        id={agent.id}
                        name={agent.displayName}
                        off={off}
                        first={false}
                        asks={heading}
                        picks={offering ? askCard!.options : []}
                        onPick={say}
                        compact={compact}
                      />
                    </Fold>
                  )}
                </>
              ) : lobby ? null : (
                <>
                  {atWork.map((id) => (
                    <AgentAtWork key={id} id={id} words={wordsFor(id)} face />
                  ))}
                  {/* While the agent you're talking with is free: what you write next reaches it. */}
                  <Fold open={!!talk && !busyWithIt}>
                    {talk && (
                      <AgentHears
                        id={talk.agents[0]}
                        words={
                          talk.agents.length > 1
                            ? tPanel("severalListen", { names: itsNames })
                            : tPanel(floor.some((one) => one.id === talk.agents[0] && one.agentState !== "idle") ? "itListens" : "itsOff", { name: itsNames })
                        }
                        onEnd={() => {
                          const seq = history?.at(-1)?.seq ?? 0;
                          endTalk(open, seq);
                          setEndedHere({ channel: open, seq });
                        }}
                        endLabel={tPanel("stopTalking", { name: itsNames })}
                      />
                    )}
                  </Fold>
                </>
              )
            }
          />

          <Composer
            key={`composer-${open}`}
            placeholder={placeholder ?? (pair ? t("sayTo", { name: title }) : t("say", { channel: named }))}
            onSend={say}
            plain={!!agent}
            asked={asking ? { question, options: askCard!.options } : null}
            onAnswer={(answer) => say(answer)}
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
