"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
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
import { CLIENT_NAMES, ClientLogo, isClientMark } from "@/lib/agentClients";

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
      const kept = rows.get(message);
      if (kept && kept.authorName === authorName && kept.reply?.authorName === replyName && !!kept.live === live) return kept;
      const line: Line = {
        id: String(message.seq),
        key: message.nonce,
        author: message.author,
        authorName,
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
  const typists = [...useTyping(open).entries()]
    .filter(([id]) => id !== me)
    .map(([id, one]) => ({ id, name: personById.get(id)?.displayName ?? one.name, agent: !!personById.get(id)?.agent }));
  const typingLine =
    typists.length === 0
      ? null
      : typists.length === 1
        ? t("typingOne", { name: typists[0].name })
        : typists.length === 2
          ? t("typingTwo", { a: typists[0].name, b: typists[1].name })
          : t("typingMany");

  // With an agent: what it's up to, whether it has picked up what you said, and a word when it isn't running.
  const tAgent = useTranslations("agentState");
  const agentNow = useAgentNow(other?.agent ? other.id : null);
  const seenSeq = state.seen[open] ?? 0;
  const lastLine = lines.at(-1);
  const seen = !!agentNow && !!lastLine && lastLine.author === me && !lastLine.sending && Number(lastLine.id) <= seenSeq;
  // What the box says with an agent: its messages reach it only while it runs, so the box says how soon,
  // and there's none while it isn't running (it's started where it runs).
  const agentPlaceholder =
    agentNow && other ? (agentNow.state === "waiting" ? tAgent("answer", { name: other.displayName }) : agentNow.state === "working" ? tAgent("addTo") : null) : null;
  const client = other?.agent?.client;
  const tool = isClientMark(client) ? CLIENT_NAMES[client] : tAgent("itsTool");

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

          {agentNow?.state === "idle" && other ? (
            <div className={cn("shrink-0", compact ? "px-2.5 pb-2.5" : "px-4 pb-4 sm:px-5 sm:pb-5")}>
              <div className="squircle flex items-center gap-2.5 rounded-[16px] bg-muted px-3.5 py-3 text-[13px] text-muted-foreground">
                {isClientMark(client) && <ClientLogo client={client} className="size-4 shrink-0" />}
                <span>
                  {other.agent?.owner && other.agent.owner !== myName
                    ? tAgent("notRunning", { owner: other.agent.owner, tool })
                    : tAgent("notRunningMine", { tool })}
                </span>
              </div>
            </div>
          ) : (
          <Composer
            key={`composer-${open}`}
            placeholder={agentPlaceholder ?? (pair ? t("sayTo", { name: title }) : t("say", { channel: named }))}
            onSend={(text, files) => {
              chat.say(open, text, files, mentionsIn(text, mentionable, me), reply ? Number(reply.id) : undefined);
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
          />
          )}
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
